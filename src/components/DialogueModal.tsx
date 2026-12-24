import { useEffect, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import type { NpcDialogue } from '../game/types';

interface DialogueModalProps {
  dialogue: NpcDialogue;
  onClose: () => void;
}

export function DialogueModal({ dialogue, onClose }: DialogueModalProps) {
  const [lineIndex, setLineIndex] = useState(0);

  useEffect(() => {
    setLineIndex(0);
  }, [dialogue.npcId]);

  const lines = dialogue.lines.length > 0 ? dialogue.lines : ['Chào bạn! Chúc bạn dạo phố vui vẻ.'];
  const isLast = lineIndex >= lines.length - 1;

  const handleNext = () => {
    if (isLast) onClose();
    else setLineIndex((i) => i + 1);
  };

  return (
    <div
      className="fixed inset-x-0 bottom-20 z-40 flex justify-center px-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Trò chuyện với ${dialogue.name}`}
    >
      <div className="w-full max-w-xl rounded-xl border border-[#e5a93c]/40 bg-[#0f1720]/96 p-4 text-slate-100 shadow-2xl sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#e5a93c]/30 bg-[#e5a93c]/15 text-[#e5a93c]">
              <MessageSquare className="h-4 w-4" />
            </div>
            <div>
              <h2
                className="text-sm font-bold text-white sm:text-base"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {dialogue.name}
              </h2>
              <p className="text-[11px] font-medium text-[#e5a93c]">
                NPC · {dialogue.role}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Đóng hội thoại"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3.5 min-h-[3.2rem] text-sm leading-relaxed text-slate-200">
          {lines[lineIndex]}
        </p>

        <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            {lineIndex + 1} / {lines.length}
          </span>
          <div className="flex items-center gap-2">
            {!isLast && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/15 px-3.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                Đóng
              </button>
            )}
            <button
              type="button"
              onClick={handleNext}
              className="rounded-lg bg-[#e5a93c] px-4 py-1.5 text-xs font-bold text-[#101820] transition-colors hover:bg-[#f0b950]"
            >
              {isLast ? 'Tạm biệt' : 'Tiếp tục'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
