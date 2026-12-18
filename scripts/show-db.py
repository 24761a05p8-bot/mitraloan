import sqlite3

def show_table(cur, title, query, max_w=28):
    cur.execute(query)
    cols = [d[0] for d in cur.description]
    rows = [[(str(v)[:max_w-3] + "..." if len(str(v)) > max_w else str(v)) for v in r] for r in cur.fetchall()]
    widths = [max([len(c)] + [len(r[i]) for r in rows]) for i, c in enumerate(cols)]
    line = "+-" + "-+-".join("-" * w for w in widths) + "-+"
    fmt  = "| " + " | ".join(f"{{:<{w}}}" for w in widths) + " |"
    print(f"\n=== {title} ({len(rows)} rows) ===")
    print(line)
    print(fmt.format(*cols))
    print(line)
    for r in rows:
        print(fmt.format(*r))
    print(line)

con = sqlite3.connect("data/mitraloan.db")
cur = con.cursor()
show_table(cur, "USERS & DIDs", "SELECT id, role, did, kyc_status FROM users", 34)
show_table(cur, "LOANS", "SELECT id, status, requested_amount, purpose FROM loans", 36)
show_table(cur, "ON-CHAIN AUDIT EVENTS", "SELECT loan_id, sequence, event_type, on_chain_hash, block_number FROM audit_events", 24)
show_table(cur, "IPFS DOCUMENTS", "SELECT loan_id, cid, sha256 FROM documents", 30)
