"""Local observation adapter for the Visual OS demo. Keep raw requests, cookies and IDs out of the trace."""
import json
import os
import time
import uuid
from pathlib import Path
from collections import deque

from app.main import app
from starlette.responses import Response

trace = Path(__file__).with_name("visual-requests.json")
run_id = os.environ["STUDIO_RUN"]
events = deque(maxlen=48)

def publish(event):
    events.appendleft(event)
    tmp = trace.with_suffix(".tmp")
    tmp.write_text(json.dumps({"run": run_id, "events": list(events)}))
    tmp.replace(trace)

@app.middleware("http")
async def observe(request, call_next):
    path = request.url.path
    if not path.startswith("/api/"):
        return await call_next(request)
    start = time.monotonic()
    event = {"id": uuid.uuid4().hex[:10], "at": int(time.time()*1000),
             "method": request.method, "path": path[:160]}
    if path.endswith("/edit"):
        try:
            data = await request.json()
            event["threshold"] = float(data["thresholds"]["escalate_above"])
        except (KeyError, TypeError, ValueError):
            pass
    response = await call_next(request)
    event["status"] = response.status_code
    if path.endswith("/delta") and response.status_code == 200:
        raw = b"".join([chunk async for chunk in response.body_iterator])
        data = json.loads(raw)
        event["summary"] = data.get("review_summary")
        event["versions"] = [data.get("baseline_version"),data.get("candidate_version")]
        event["basis"] = data.get("basis")
        event["metrics"] = [{key:row.get(key) for key in ("metric","before","after","change")} for row in data.get("rows",[])[:30]]
        restored = Response(raw, status_code=response.status_code)
        restored.raw_headers = list(response.raw_headers)
        response = restored
    event["ms"] = round((time.monotonic()-start)*1000)
    publish(event)
    return response
