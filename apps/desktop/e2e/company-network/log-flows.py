# The proxy's log for the company network trial: which hosts were asked for, and what came back.
# Only the method, the host and the answer, never a path or a header (they may hold a token).
from mitmproxy import http


def response(flow: http.HTTPFlow) -> None:
    print(f"{flow.request.method} {flow.request.pretty_host} {flow.response.status_code}", flush=True)


def error(flow: http.HTTPFlow) -> None:
    print(f"FAILED {flow.request.method} {flow.request.pretty_host}: {flow.error}", flush=True)


def websocket_start(flow: http.HTTPFlow) -> None:
    print(f"WEBSOCKET {flow.request.pretty_host}", flush=True)
