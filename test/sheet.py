"""How the sheet stores a pushed row, as hub/Code.gs writeRows_ does it. Every test hub uses this."""


def store(tables, item, ts):
    table = tables.setdefault(item["table"], {})
    row = item["row"]
    cur = table.get(row["id"])
    changed = item.get("changed")
    # a row the sheet already has, with a field list: only those fields are written
    keys = [k for k in changed if k in row] if cur and isinstance(changed, list) else list(row)
    new = cur is None
    if new:
        cur = table[row["id"]] = {"del": ""}
    for k in keys:
        v = row[k]
        if k == "del":
            # the sheet keeps the first time it was deleted, whatever the app sent
            cur["del"] = (cur.get("del") or ts) if v else ""
        elif k not in ("id", "ts"):
            cur[k] = "%.2f" % v if isinstance(v, (int, float)) and not isinstance(v, bool) else v
    cur["id"], cur["ts"] = row["id"], ts
