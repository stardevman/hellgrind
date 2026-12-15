"""Docker'daki Hell Grind'in (make up) veritabanını ve nesne deposunu Mac uygulamasının yerleşik hattına aktarır.

Kaynak yalnızca okunur: Docker kurulumunda hiçbir şey değişmez, silinmez. Hedef (bu uygulamanın veritabanı) boş olmalı;
doluysa --replace verilmedikçe aktarım başlamaz (Mac uygulaması bunu kullanıcıya sorar).
Hedef şema kaynaktan yeni olabilir: her tabloda iki tarafta da bulunan sütunlar kopyalanır, yeni sütunlar varsayılanını
alır. Ortam değişkenleri (DATABASE_URL, S3_*) hgctl.py'den gelir.

  python import_docker.py [--replace] [--src-db URL] [--src-s3 http://localhost:9000]
"""
import argparse
import os
import sys

import boto3
import psycopg
from botocore.config import Config
from psycopg import sql


def say(msg: str) -> None:
    print(f"HG-STATUS {msg}", flush=True)


def pg_url(sqlalchemy_url: str) -> str:
    return sqlalchemy_url.replace("postgresql+psycopg://", "postgresql://")


def copy_db(src_url: str, dst_url: str, replace: bool) -> None:
    try:
        src = psycopg.connect(src_url, connect_timeout=5)
    except psycopg.OperationalError:
        sys.exit("HG-ERROR Docker'daki veritabanına ulaşılamadı (localhost:5433). Docker Desktop'ı açıp repo klasöründe "
                 "`make up` çalıştır, sonra yeniden dene.")
    dst = psycopg.connect(dst_url, autocommit=False)
    with src, dst:
        tables = [r[0] for r in dst.execute(
            "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'schema_migrations' "
            "ORDER BY tablename")]
        src_tables = {r[0] for r in src.execute("SELECT tablename FROM pg_tables WHERE schemaname='public'")}
        if not dst.execute("SELECT to_regclass('public.projects')").fetchone()[0]:
            sys.exit("HG-ERROR Hedef veritabanının şeması kurulmamış: önce uygulamayı bir kez açıp panelin açılmasını bekle.")
        if dst.execute("SELECT count(*) FROM projects").fetchone()[0] and not replace:
            sys.exit("HG-ERROR Bu uygulamada zaten projeler var; üzerine yazmak için --replace gerekir.")
        dst.execute("SET session_replication_role = replica")      # yabancı anahtarlar sırasız kopyada denetlenmez
        dst.execute(sql.SQL("TRUNCATE {} CASCADE").format(sql.SQL(", ").join(sql.Identifier(t) for t in tables)))
        total = 0
        for t in tables:
            if t not in src_tables:
                continue
            cols_q = ("SELECT column_name FROM information_schema.columns WHERE table_schema='public' "
                      "AND table_name=%s ORDER BY ordinal_position")
            dcols = [r[0] for r in dst.execute(cols_q, (t,))]
            scols = {r[0] for r in src.execute(cols_q, (t,))}
            cols = [c for c in dcols if c in scols]
            if not cols:
                continue
            ident = sql.SQL(", ").join(sql.Identifier(c) for c in cols)
            n = 0
            with src.cursor().copy(sql.SQL("COPY {} ({}) TO STDOUT").format(sql.Identifier(t), ident)) as out, \
                    dst.cursor().copy(sql.SQL("COPY {} ({}) FROM STDIN").format(sql.Identifier(t), ident)) as inp:
                for chunk in out:
                    inp.write(chunk)
                    n += 1
            rows = dst.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(t))).fetchone()[0]
            total += rows
            if rows:
                say(f"veritabanı: {t} ({rows} satır)")
        # BIGSERIAL sayaçları kopyalanan en büyük değerden devam etsin.
        for t, c, seq in dst.execute(
                "SELECT table_name, column_name, pg_get_serial_sequence(quote_ident(table_name), column_name) "
                "FROM information_schema.columns WHERE table_schema='public' AND column_default LIKE 'nextval%%'").fetchall():
            if seq:
                dst.execute(sql.SQL("SELECT setval(%s, COALESCE((SELECT max({}) FROM {}), 0) + 1, false)").format(
                    sql.Identifier(c), sql.Identifier(t)), (seq,))
        dst.execute("SET session_replication_role = DEFAULT")
        dst.commit()
        say(f"veritabanı aktarıldı: {len(tables)} tablo, {total} satır")


def copy_objects(src_endpoint: str, bucket: str) -> None:
    cfg = Config(signature_version="s3v4", s3={"addressing_style": "path"}, retries={"max_attempts": 3})
    src = boto3.client("s3", endpoint_url=src_endpoint, aws_access_key_id="minio", aws_secret_access_key="minio12345",
                       region_name="us-east-1", config=cfg)
    dst = boto3.client("s3", endpoint_url=os.environ["S3_ENDPOINT_URL"], aws_access_key_id=os.environ["S3_ACCESS_KEY"],
                       aws_secret_access_key=os.environ["S3_SECRET_KEY"], region_name="us-east-1", config=cfg)
    try:
        dst.head_bucket(Bucket=bucket)
    except Exception:
        dst.create_bucket(Bucket=bucket)
    have = {}
    for page in dst.get_paginator("list_objects_v2").paginate(Bucket=bucket):
        have.update({o["Key"]: o["Size"] for o in page.get("Contents", [])})
    n = copied = size = 0
    try:
        pages = list(src.get_paginator("list_objects_v2").paginate(Bucket=bucket))
    except Exception:
        sys.exit(f"HG-ERROR Docker'daki nesne deposuna ulaşılamadı ({src_endpoint}).")
    objs = [o for p in pages for o in p.get("Contents", [])]
    for o in objs:
        n += 1
        if have.get(o["Key"]) == o["Size"]:
            continue
        body = src.get_object(Bucket=bucket, Key=o["Key"])
        dst.upload_fileobj(body["Body"], bucket, o["Key"],
                           ExtraArgs={"ContentType": body.get("ContentType") or "application/octet-stream"})
        copied += 1
        size += o["Size"]
        if copied % 25 == 0:
            say(f"dosyalar: {n}/{len(objs)} ({size / 1e9:.2f} GB)")
    say(f"dosyalar aktarıldı: {copied} yeni, {len(objs) - copied} zaten vardı ({size / 1e9:.2f} GB)")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--replace", action="store_true")
    ap.add_argument("--src-db", default="postgresql://hg:hg@127.0.0.1:5433/hellgrind")
    ap.add_argument("--src-s3", default="http://127.0.0.1:9000")
    ap.add_argument("--bucket", default=os.environ.get("S3_BUCKET", "hellgrind-media"))
    a = ap.parse_args()
    say("Docker'daki veritabanı aktarılıyor…")
    copy_db(a.src_db, pg_url(os.environ["DATABASE_URL"]), a.replace)
    say("Docker'daki videolar ve görseller aktarılıyor…")
    copy_objects(a.src_s3, a.bucket)
    print("HG-DONE", flush=True)


if __name__ == "__main__":
    main()
