"""SQLite and Python client. No SQL or scripts are sent to the receiver."""

import json, socket, sqlite3, sys


def fetch(table, start, days):
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(22)
        s.connect("/run/raccoon-analysis.sock")
        s.sendall(
            (json.dumps(dict(table=table, start=start, days=days)) + "\n").encode()
        )
        data = json.loads(s.makefile("rb").readline(512002))
        if "error" in data:
            raise ValueError(data["error"])
        return data


def dataset(start, days, *tables):
    db = sqlite3.connect(":memory:")
    db.execute("pragma temp_store=memory")
    db.execute(
        "create table metadata(dataset,zone,baseline_complete,receiver_contact_age_min)"
    )
    for name in tables or ("daily",):
        data = fetch(name, start, days)
        cols = data["columns"]
        db.execute(f'create table "{name}" ({",".join(cols)})')
        db.executemany(
            f'insert into "{name}" values ({",".join("?" for _ in cols)})', data["rows"]
        )
        db.execute(
            "insert into metadata values (?,?,?,?)",
            (
                name,
                data["zone"],
                data["baseline_complete"],
                data.get("receiver_contact_age_min"),
            ),
        )
    db.commit()
    db.execute("pragma query_only=on")
    return db


if __name__ == "__main__":
    if len(sys.argv) == 1 or sys.argv[1] == "--help":
        print(open(__file__.replace("dataset.py", "README.md")).read())
    else:
        print(json.dumps(fetch(sys.argv[1], sys.argv[2], int(sys.argv[3]))))
