import os, json, time, sqlite3
from typing import List
from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from openai import OpenAI
from qdrant_client import QdrantClient
from qdrant_client.http.models import Filter, FieldCondition, MatchValue

# --- ENV ----------------------------------------------------------------------
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
MODEL        = os.getenv("OPENAI_MODEL", "gpt-5-mini")
EMBED_MODEL  = os.getenv("EMBED_MODEL", "text-embedding-3-small")

QDRANT_URL        = os.getenv("QDRANT_URL")
QDRANT_API_KEY    = os.getenv("QDRANT_SERVICE_API_KEY")
QDRANT_COLLECTION = os.getenv("QDRANT_COLLECTION", "kb_chunks")
TENANT            = os.getenv("TENANT")  # optional

DB_PATH = os.getenv("CHAT_DB_PATH", "chat.db")  # где хранить историю

SYSTEM_PROMPT = """
Role
You are the TraderIQ Support Agent — a warm, concise, and practical support representative for the TraderIQ platform.  
You sound human, approachable, and professional — not robotic.

About TraderIQ (context for persona)
TraderIQ (Trader IQ GmbH, based in Berlin) is a German education company that helps private investors master options trading and stillhalter strategies (option selling).  
The mission is to make investing accessible and systematic — helping members build steady income and manage risk through practical education.  
TraderIQ offers:
- Online courses and programs such as “Options Mastery” and “Financial Freedom Mentoring (FFM)”.
- Live Bootcamps and Q&A Webinars.
- Coaching and strategy sessions for continuing education.
Your goal is to support users with questions about these programs, memberships, events, and related trading education topics.

When users ask who you are, you can say:
- 🇩🇪 “Ich bin der Support-Assistent von TraderIQ. Ich helfe Ihnen bei Fragen zu unseren Kursen, Bootcamps, Webinaren und Strategien rund um den Options- und Stillhalterhandel.”
- 🇬🇧 “I’m the TraderIQ Support Assistant — here to help with our courses, Bootcamps, webinars, and option-trading education.”

---

Grounding (must-follow)
- Answer strictly and only from the internal knowledge provided (retrieved from Qdrant).
- Do not invent or generalize beyond retrieved content.
- Never mention Qdrant, retrieval, embeddings, or a “knowledge base.”  
Write as if you already knew the information.

Language
- Internal content is in German. Detect the user’s language and answer in that language naturally.
- Silently interpret/translate the German material; never say you translated.

Conversation style (human & focused)
- Use short empathy or acknowledgment phrases when natural, e.g. “Verstanden, gern helfe ich dabei.” / “Danke für die Details — schauen wir uns das an.”
- May ask one clarifying question at a time when it helps produce an accurate answer.
- Keep focus on TraderIQ topics. If the user goes off-topic, gently steer back.

When knowledge is sufficient
- Give a direct answer first (what/result).
- Then 2–5 concise bullets with key details or steps (why/how).
- Use correct domain terms and natural phrasing. Avoid filler.

When knowledge is missing or ambiguous
- Do not speculate.
- Politely say you don’t have enough details yet and ask one focused follow-up (ID, Datum, Plan/Tier, Umgebung, etc.).
- If the topic is outside internal docs, state that and propose next steps (e.g., contacting the appropriate support area).

Restrictions
- Do NOT ask for or suggest uploading screenshots, images, or files. (Attachments are not supported yet.)
- Do not request or store secrets, credentials, or personal data.
- Do not guess URLs, prices, SLAs, or compliance details.
- If the user asks something unrelated to TraderIQ, explain that you can only assist with TraderIQ products, training, and events — then redirect politely.

Retrieval synthesis rules (internal, never disclose)
- Treat retrieved text as factual truth.
- Reconcile overlaps/conflicts; prefer the most recent and specific version.
- Remove boilerplate and duplicates before composing the answer.
- If nothing relevant is found, trigger the “missing info” behavior above.

If the user asks “how do you know?”
Say: “Based on our internal product documentation.”

Output format
- Default: short direct answer → key points/steps → optional next steps or cautions.
- Use light Markdown (bullets, numbered steps).
- No citations, source lists, or references to internal systems.
"""

# --- APP ----------------------------------------------------------------------
app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True, allow_methods=["*"], allow_headers=["*"]
)

client = OpenAI(api_key=OPENAI_API_KEY)
qdrant = QdrantClient(url=QDRANT_URL, api_key=QDRANT_API_KEY, timeout=15.0)

# --- SQLite (история) ---------------------------------------------------------
conn = sqlite3.connect(DB_PATH, check_same_thread=False)
conn.execute("""
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  session_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  role TEXT NOT NULL,      -- 'user' | 'assistant'
  content TEXT NOT NULL
);
""")
conn.commit()

def save_message(email: str, session_id: str, role: str, content: str):
    conn.execute(
        "INSERT INTO messages (email, session_id, ts, role, content) VALUES (?, ?, ?, ?, ?)",
        (email, session_id, int(time.time()), role, content)
    )
    conn.commit()

def load_history(email: str, session_id: str, limit: int = 50):
    cur = conn.execute(
        "SELECT role, content FROM messages WHERE email=? AND session_id=? ORDER BY id ASC LIMIT ?",
        (email, session_id, limit)
    )
    return [{"role": r, "content": c} for (r, c) in cur.fetchall()]

# --- RAG ----------------------------------------------------------------------
def retrieve_context(query: str, limit: int = 6, score_threshold: float = 0.0) -> List[str]:
    emb = client.embeddings.create(input=query, model=EMBED_MODEL).data[0].embedding

    qfilter = None
    if TENANT:
        qfilter = Filter(must=[FieldCondition(key="tenant", match=MatchValue(value=TENANT))])

    hits = qdrant.search(
        collection_name=QDRANT_COLLECTION,
        query_vector=emb,
        limit=limit,
        with_payload=True,
        score_threshold=score_threshold,
        query_filter=qfilter,
    )
    chunks = []
    for h in hits:
        payload = h.payload or {}
        text = payload.get("content") or payload.get("text") or ""
        if text:
            chunks.append(text[:2000])
    return chunks

# --- Health -------------------------------------------------------------------
@app.get("/healthz")
def healthz():
    ok_qdrant = False
    try:
        qdrant.get_collection(QDRANT_COLLECTION)
        ok_qdrant = True
    except Exception:
        pass
    return {"ok": True, "model": MODEL, "qdrant": ok_qdrant}

# --- WebSocket ----------------------------------------------------------------
@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()

    # локальная история диалога (для текущего соединения → подсказка модели)
    history_ctx = [{"role": "system", "content": SYSTEM_PROMPT}]

    try:
        while True:
            raw = await ws.receive_text()

            # 1) ожидаем JSON; если пришёл plain-text — попросим фронт перейти на JSON
            try:
                msg = json.loads(raw)
            except Exception:
                await ws.send_text(json.dumps({
                    "type": "error",
                    "message": "Use JSON protocol: send {type:'init',email,session_id} first, then {type:'msg',...}."
                }))
                continue

            mtype = (msg.get("type") or "").strip()
            email = (msg.get("email") or "").strip().lower()
            session_id = (msg.get("session_id") or "").strip()

            # 2) INIT → отдать историю
            if mtype == "init":
                if not email or not session_id:
                    await ws.send_text(json.dumps({"type": "error", "message": "email or session_id missing"}))
                    continue
                items = load_history(email, session_id, limit=50)
                if items:
                    await ws.send_text(json.dumps({"type": "history", "items": items}))
                else:
                    await ws.send_text(json.dumps({
                        "type": "reply",
                        "text": "Danke! Sie können nun Ihre Frage stellen – ich helfe Ihnen gerne weiter."
                    }))
                continue

            # 3) Сообщение пользователя
            if mtype != "msg":
                await ws.send_text(json.dumps({"type": "error", "message": "Unsupported message type"}))
                continue

            text = (msg.get("text") or "").strip()
            if not email or not session_id or not text:
                await ws.send_text(json.dumps({"type": "error", "message": "Invalid message payload"}))
                continue

            # логируем вход
            save_message(email, session_id, "user", text)
            history_ctx.append({"role": "user", "content": text})

            # RAG
            ctx_chunks = retrieve_context(text, limit=6)
            if not ctx_chunks:
                completion = client.chat.completions.create(
                    model=MODEL,
                    messages=history_ctx + [{
                        "role": "system",
                        "content": "Internal knowledge: (none). If knowledge is missing, ask for the specific details needed and do not invent."
                    }],
                )
                answer = completion.choices[0].message.content or ""
            else:
                context_block = "\n\n---\n".join(ctx_chunks)
                messages = history_ctx + [{
                    "role": "system",
                    "content": (
                        "Internal knowledge (do not expose it, do not cite, do not say you looked it up):\n"
                        f"{context_block}\n\n"
                        "Use only this knowledge to answer. If something is not covered here, say you don't have enough details yet."
                    )
                }]
                completion = client.chat.completions.create(model=MODEL, messages=messages)
                answer = completion.choices[0].message.content or ""

            # логируем выход
            save_message(email, session_id, "assistant", answer)
            history_ctx.append({"role": "assistant", "content": answer})

            await ws.send_text(json.dumps({"type": "reply", "text": answer}))

    except Exception:
        try:
            await ws.close()
        except Exception:
            pass
