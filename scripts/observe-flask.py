"""Launch a trusted Flask app with opt-in loopback HTTP/SQLite observation.

Use Studio's Connect backend telemetry settings, then run in the app venv:
    python /path/to/observe-flask.py myapp --port 5090
"""
import argparse
import contextvars
import http.client
import json
import os
import re
import secrets
import sqlite3
import sys
from functools import wraps
import time
import urllib.parse

from flask import request
from flask.cli import ScriptInfo

state = contextvars.ContextVar("trace", default=None)


def statement(raw):
    # This callback sees expanded statements. Keep only their operation.
    trace = state.get()
    if trace is None or len(trace["queries"]) >= 48:
        return
    op = raw.lstrip().split(None, 1)[0].upper() if raw.strip() else ""
    if op in {"INSERT", "UPDATE", "SELECT", "DELETE", "COMMIT", "ROLLBACK"}:
        trace["queries"].append((op, time.time_ns()))


def instrument(connect):
    @wraps(connect)
    def open_connection(*args, **kwargs):
        db = connect(*args, **kwargs)
        db.set_trace_callback(statement)
        return db
    return open_connection


def attrs(fields):
    return [{"key": k, "value": {"stringValue": str(v)}} for k, v in fields.items()]


def export(trace, status, pattern, method):
    tid, parent = secrets.token_hex(16), secrets.token_hex(8)
    spans = [dict(traceId=tid, spanId=parent, kind=2, startTimeUnixNano=trace["at"],
                  endTimeUnixNano=time.time_ns(), attributes=attrs({
                      "http.route": pattern, "http.request.method": method,
                      "http.response.status_code": status}))]
    for op, at in trace["queries"]:
        spans.append(dict(traceId=tid, parentSpanId=parent, spanId=secrets.token_hex(8),
                          kind=3, startTimeUnixNano=at, endTimeUnixNano=at,
                          attributes=attrs({"db.system.name": "sqlite", "db.operation.name": op})))
    batch = {"resourceSpans": [{"resource": {"attributes": attrs({"service.name": "flask"})},
                                "scopeSpans": [{"spans": spans}]}]}
    conn = http.client.HTTPConnection("127.0.0.1", endpoint.port, timeout=0.7)
    try:
        conn.request("POST", "/v1/traces", json.dumps(batch),
                     {"Content-Type": "application/json", "x-studio-token": token})
        reply = conn.getresponse()
        reply.read()
        if reply.status != 200:
            print("Trace rejected. Reconnect telemetry.", file=sys.stderr)
    except (OSError, http.client.HTTPException):
        print("Studio telemetry unavailable.", file=sys.stderr)
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("app", help="Flask module or factory")
    parser.add_argument("--port", type=int, default=5090)
    args = parser.parse_args()
    endpoint = urllib.parse.urlsplit(os.environ.get("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", ""))
    token = os.environ.pop("OTEL_EXPORTER_OTLP_TRACES_HEADERS", "").removeprefix("x-studio-token=")
    if not (endpoint.scheme == "http" and endpoint.hostname == "127.0.0.1"
            and endpoint.port and endpoint.path == "/v1/traces" and re.fullmatch("[0-9a-f]{64}", token)):
        parser.error("Enable Studio loopback telemetry and export its settings first.")
    sqlite3.connect = instrument(sqlite3.connect)
    app = ScriptInfo(app_import_path=args.app).load_app()
    original = app.wsgi_app

    def wrapped(environ, start_response):
        reset = state.set({"at": time.time_ns(), "queries": []})
        try:
            return original(environ, start_response)
        finally:
            state.reset(reset)

    app.wsgi_app = wrapped

    @app.after_request
    def record(response):
        if request.url_rule and state.get():
            export(state.get(), response.status_code, request.url_rule.rule, request.method)
        return response

    app.run(host="127.0.0.1", port=args.port, debug=False, use_reloader=False)
