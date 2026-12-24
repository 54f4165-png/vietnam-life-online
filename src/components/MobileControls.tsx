import { useRef, useState } from 'react';
import { ArrowUp, Car, Footprints, Hand, OctagonX } from 'lucide-react';

interface MobileControlsProps {
  hasInteraction: boolean;
  interactionLabel?: string;
  hasVehiclePrompt: boolean;
  isDriving: boolean;
  onMove: (x: number, y: number) => void;
  onSprint: (active: boolean) => void;
  onJump: () => void;
  onInteract: () => void;
  onToggleVehicle: () => void;
}

export function MobileControls({
  hasInteraction,
  hasVehiclePrompt,
  isDriving,
  onMove,
  onSprint,
  onJump,
  onInteract,
  onToggleVehicle,
}: MobileControlsProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [sprinting, setSprinting] = useState(false);

  const maxRadius = 38;

  const updateStick = (clientX: number, clientY: number) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }
    setKnob({ x: dx, y: dy });
    onMove(dx / maxRadius, dy / maxRadius);
  };

  const resetStick = () => {
    pointerIdRef.current = null;
    setKnob({ x: 0, y: 0 });
    onMove(0, 0);
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-20 flex items-end justify-between px-4 sm:px-6 md:hidden">
      {/* Left virtual thumbstick */}
      <div
        ref={padRef}
        onPointerDown={(e) => {
          e.stopPropagation();
          pointerIdRef.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateStick(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (pointerIdRef.current !== e.pointerId) return;
          updateStick(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (pointerIdRef.current === e.pointerId) resetStick();
        }}
        onPointerCancel={resetStick}
        className="no-touch-callout pointer-events-auto relative flex h-28 w-28 items-center justify-center rounded-full border border-white/20 bg-[#0e151d]/70"
        aria-label="Cần điều khiển di chuyển"
      >
        <div
          className="h-12 w-12 rounded-full border border-[#e5a93c]/70 bg-[#e5a93c]/35"
          style={{
            transform: `translate(${knob.x}px, ${knob.y}px)`,
          }}
        />
      </div>

      {/* Right action buttons */}
      <div className="pointer-events-auto flex flex-col items-end gap-2">
        {(hasVehiclePrompt || isDriving) && (
          <button
            type="button"
            onClick={onToggleVehicle}
            className="flex h-11 items-center justify-center gap-1.5 rounded-full border border-sky-300/60 bg-sky-500 px-4 text-xs font-bold text-[#0b1118] shadow-lg active:scale-95"
          >
            <Car className="h-4 w-4" />
            <span>{isDriving ? 'Xuống xe' : 'Lên xe'}</span>
          </button>
        )}
        {hasInteraction && !isDriving && (
          <button
            type="button"
            onClick={onInteract}
            className="flex h-11 items-center justify-center gap-1.5 rounded-full border border-[#e5a93c]/60 bg-[#e5a93c] px-4 text-xs font-bold text-[#111922] shadow-lg active:scale-95"
          >
            <Hand className="h-4 w-4" />
            <span>Tương tác</span>
          </button>
        )}
        <div className="flex items-center gap-2.5">
          {!isDriving && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                setSprinting(true);
                onSprint(true);
              }}
              onPointerUp={() => {
                setSprinting(false);
                onSprint(false);
              }}
              onPointerCancel={() => {
                setSprinting(false);
                onSprint(false);
              }}
              className={`no-touch-callout flex h-12 w-12 items-center justify-center rounded-full border text-white transition-transform active:scale-95 ${
                sprinting
                  ? 'border-[#e5a93c] bg-[#e5a93c]/85 text-[#111922]'
                  : 'border-white/20 bg-[#0e151d]/80'
              }`}
              aria-label="Chạy nhanh"
            >
              <Footprints className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onJump();
            }}
            className="no-touch-callout flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-[#1b2733]/90 text-white active:scale-95"
            aria-label={isDriving ? 'Phanh xe' : 'Nhảy'}
          >
            {isDriving ? (
              <OctagonX className="h-6 w-6 text-rose-400" />
            ) : (
              <ArrowUp className="h-6 w-6" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
