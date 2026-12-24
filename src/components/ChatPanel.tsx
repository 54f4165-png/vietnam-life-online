import { useEffect, useRef, useState } from 'react';
import { MessageSquare, MessageSquareOff, Send, X } from 'lucide-react';
import type { ChatChannel, ChatMessage } from '../game/types';

interface ChatPanelProps {
  messages: ChatMessage[];
  open: boolean;
  hasParty: boolean;
  privateTarget: { id: string; displayName: string } | null;
  onSetOpen: (open: boolean) => void;
  onClearPrivateTarget: () => void;
  onSend: (content: string, channel: ChatChannel, targetId?: string) => Promise<{ ok: boolean; error?: string }>;
  onSelectChannel?: (ch: ChatChannel) => void;
  focusNonce?: number;
}

const CHANNEL_LABELS: Record<ChatChannel, string> = {
  global: 'Toàn phòng',
  local: 'Khu vực 30m',
  private: 'Riêng',
  party: 'Nhóm',
};

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function ChatPanel({
  messages,
  open,
  hasParty,
  privateTarget,
  onSetOpen,
  onClearPrivateTarget,
  onSend,
  focusNonce = 0,
}: ChatPanelProps) {
  const [channel, setChannel] = useState<ChatChannel>('global');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (privateTarget) setChannel('private');
  }, [privateTarget]);

  useEffect(() => {
    if (open && focusNonce > 0) {
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open, focusNonce]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, open, channel]);

  const visibleMessages = messages.filter((m) => {
    if (m.isSystem) return true;
    if (channel === 'global') return true;
    if (channel === 'local') return m.channel === 'local';
    if (channel === 'party') return m.channel === 'party';
    if (channel === 'private') return m.channel === 'private';
    return true;
  });

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    if (channel === 'private' && !privateTarget) {
      setErrorText('Hãy chọn một người chơi để nhắn riêng.');
      return;
    }
    if (channel === 'party' && !hasParty) {
      setErrorText('Bạn chưa tham gia nhóm nào.');
      return;
    }
    setSending(true);
    setErrorText(null);
    const res = await onSend(text, channel, channel === 'private' ? privateTarget?.id : undefined);
    setSending(false);
    if (res.ok) {
      setDraft('');
    } else {
      setErrorText(res.error || 'Không gửi được tin nhắn.');
    }
  };

  if (!open) {
    return (
      <div className="fixed bottom-20 left-3 z-20 sm:left-4">
        <button
          type="button"
          onClick={() => onSetOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0e151d]/92 px-3 py-2 text-xs font-medium text-slate-200 shadow-lg hover:bg-[#17212c]"
          title="Mở chat (Enter)"
        >
          <MessageSquare className="h-4 w-4 text-[#e5a93c]" />
          <span>Chat</span>
          {messages.length > 0 && (
            <span className="font-mono text-[10px] text-slate-400 tabular-nums">
              {messages.length}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <div className="fixed bottom-20 left-3 z-25 flex w-[min(92vw,360px)] flex-col overflow-hidden rounded-xl border border-white/15 bg-[#0e151d]/94 shadow-2xl sm:left-4">
      {/* Header + Channel Tabs */}
      <div className="flex items-center justify-between border-b border-white/10 px-2.5 py-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {(['global', 'local', 'private', 'party'] as ChatChannel[]).map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => {
                setChannel(ch);
                setErrorText(null);
              }}
              className={`whitespace-nowrap shrink-0 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                channel === ch
                  ? 'bg-[#e5a93c] text-[#101820]'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {CHANNEL_LABELS[ch]}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => onSetOpen(false)}
          className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-white"
          title="Ẩn khung chat"
          aria-label="Ẩn khung chat"
        >
          <MessageSquareOff className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Private target indicator */}
      {channel === 'private' && privateTarget && (
        <div className="flex items-center justify-between border-b border-white/10 bg-[#141f2b] px-3 py-1 text-[11px] text-sky-300">
          <span className="truncate">Đang nhắn riêng với: {privateTarget.displayName}</span>
          <button
            type="button"
            onClick={onClearPrivateTarget}
            className="ml-2 text-slate-400 hover:text-white"
            aria-label="Hủy người nhận"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Messages List */}
      <div
        ref={listRef}
        className="vlo-scroll max-h-44 min-h-28 space-y-1.5 overflow-y-auto px-3 py-2 text-xs select-text"
      >
        {visibleMessages.length === 0 ? (
          <p className="py-6 text-center text-[11px] text-slate-500">
            Chưa có tin nhắn trong kênh {CHANNEL_LABELS[channel].toLowerCase()}.
          </p>
        ) : (
          visibleMessages.map((msg) => (
            <div key={msg.id} className="leading-snug break-words">
              {msg.isSystem ? (
                <p className="text-[11px] text-[#e5a93c]/90">{msg.content}</p>
              ) : (
                <p className="text-slate-200">
                  <span className="mr-1.5 font-mono text-[10px] text-slate-500 tabular-nums">
                    {formatClock(msg.timestamp)}
                  </span>
                  <span
                    className={`mr-1 font-semibold ${
                      msg.channel === 'private'
                        ? 'text-sky-300'
                        : msg.channel === 'party'
                          ? 'text-emerald-300'
                          : msg.channel === 'local'
                            ? 'text-amber-300'
                            : 'text-white'
                    }`}
                  >
                    {msg.senderName}
                    {msg.channel === 'private' && msg.targetName ? ` → ${msg.targetName}` : ''}:
                  </span>
                  <span>{msg.content}</span>
                </p>
              )}
            </div>
          ))
        )}
      </div>

      {errorText && (
        <div className="border-t border-rose-500/30 bg-rose-950/60 px-3 py-1 text-[11px] text-rose-200">
          {errorText}
        </div>
      )}

      {/* Input Bar */}
      <form onSubmit={handleSubmit} className="flex items-center gap-1.5 border-t border-white/10 p-2">
        <input
          ref={inputRef}
          type="text"
          value={draft}
          maxLength={180}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              (e.target as HTMLInputElement).blur();
            }
          }}
          placeholder={`Nhắn ${CHANNEL_LABELS[channel].toLowerCase()}...`}
          className="flex-1 rounded-lg border border-white/10 bg-[#090e14] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#e5a93c]"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#e5a93c] text-[#101820] transition-colors hover:bg-[#f0b950] disabled:opacity-40"
          aria-label="Gửi tin nhắn"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
