"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MessageCircle, Send, ShieldAlert } from "lucide-react";
import { useApp } from "@/app/providers";
import { postLobbyAction } from "@/components/use-lobby";
import type { ChatChannel, LobbyView } from "@/lib/types";

export function GameChat({
  lobby,
  viewerId,
  onLobbyUpdate,
}: {
  lobby: LobbyView;
  viewerId: string;
  onLobbyUpdate: (next: LobbyView) => void;
}) {
  const { t, buzz, failWith } = useApp();
  const isMafia = lobby.me.role === "mafia";
  const finished = lobby.status === "completed";
  const canSeeMafia = isMafia || finished;
  const canSendPublic = finished || lobby.me.alive;
  const canSendMafia = isMafia && !finished && lobby.me.alive;

  const [channel, setChannel] = useState<ChatChannel>("public");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  const activeChannel: ChatChannel = channel === "mafia" && !canSeeMafia ? "public" : channel;

  const messages = useMemo(
    () => (lobby.chat ?? []).filter((m) => m.channel === activeChannel),
    [lobby.chat, activeChannel],
  );

  const mafiaCount = useMemo(
    () => (lobby.chat ?? []).filter((m) => m.channel === "mafia").length,
    [lobby.chat],
  );

  const publicCount = useMemo(
    () => (lobby.chat ?? []).filter((m) => m.channel === "public").length,
    [lobby.chat],
  );

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, activeChannel]);

  const canSend = activeChannel === "mafia" ? canSendMafia : canSendPublic;

  const quickPhrases =
    activeChannel === "mafia"
      ? [t.quickMafia1, t.quickMafia2, t.quickMafia3]
      : [t.quickPub1, t.quickPub2, t.quickPub3, t.quickPub4];

  async function send(raw: string) {
    const value = raw.trim();
    if (!value || sending || !canSend) return;
    setSending(true);
    const result = await postLobbyAction<{ lobby?: LobbyView }>({
      action: "chat",
      lobbyId: lobby.id,
      channel: activeChannel,
      text: value,
    });
    setSending(false);
    if (!result.ok) {
      buzz("error");
      failWith(result.error, result.code);
      return;
    }
    setText("");
    buzz("light");
    if (result.data.lobby) {
      onLobbyUpdate(result.data.lobby);
    }
  }

  return (
    <section
      className={`game-chat${activeChannel === "mafia" ? " is-mafia-channel" : ""}`}
      aria-label={t.chatTitle}
    >
      <div className="chat-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeChannel === "public"}
          className={`chat-tab${activeChannel === "public" ? " is-active" : ""}`}
          onClick={() => {
            buzz("select");
            setChannel("public");
          }}
        >
          <MessageCircle size={14} />
          <span>{t.chatPublic}</span>
          {publicCount > 0 ? <em className="chat-count">{publicCount}</em> : null}
        </button>

        {canSeeMafia ? (
          <button
            type="button"
            role="tab"
            aria-selected={activeChannel === "mafia"}
            className={`chat-tab is-mafia${activeChannel === "mafia" ? " is-active" : ""}`}
            onClick={() => {
              buzz("select");
              setChannel("mafia");
            }}
          >
            <ShieldAlert size={14} />
            <span>{t.chatMafia}</span>
            {mafiaCount > 0 ? <em className="chat-count">{mafiaCount}</em> : null}
          </button>
        ) : null}
      </div>

      {activeChannel === "mafia" && !finished ? (
        <p className="chat-secret-note">{t.chatMafiaSecret}</p>
      ) : null}

      <div className="chat-messages" ref={listRef}>
        {messages.length === 0 ? (
          <p className="chat-empty">
            {activeChannel === "mafia" ? t.chatMafiaEmpty : t.chatEmpty}
          </p>
        ) : (
          messages.map((msg) => {
            const mine = msg.senderId === viewerId;
            return (
              <div
                key={msg.id}
                className={`chat-bubble${mine ? " is-mine" : ""}${
                  msg.channel === "mafia" ? " is-mafia" : ""
                }`}
              >
                <div className="chat-meta">
                  <strong>{mine ? t.me : msg.senderName}</strong>
                  {msg.isBot && !mine ? <span className="ai-badge">{t.aiBadge}</span> : null}
                </div>
                <p>{msg.text}</p>
              </div>
            );
          })
        )}
      </div>

      {canSend ? (
        <>
          <div className="quick-chips">
            {quickPhrases.map((phrase) => (
              <button
                key={phrase}
                type="button"
                className="quick-chip"
                disabled={sending}
                onClick={() => void send(phrase)}
              >
                {phrase}
              </button>
            ))}
          </div>

          <form
            className="chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={activeChannel === "mafia" ? t.chatMafiaPlaceholder : t.chatPlaceholder}
              maxLength={240}
              disabled={sending}
              aria-label={t.chatPlaceholder}
            />
            <button
              type="submit"
              className="chat-send-btn"
              disabled={sending || text.trim().length === 0}
              aria-label={t.send}
            >
              <Send size={15} />
            </button>
          </form>
        </>
      ) : (
        <p className="chat-locked">{t.chatDeadNote}</p>
      )}
    </section>
  );
}
