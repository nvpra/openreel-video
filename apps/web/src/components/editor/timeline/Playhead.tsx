import React, { useLayoutEffect, useRef } from "react";
import { useTimelineStore } from "../../../stores/timeline-store";

interface PlayheadProps {
  position?: number;
  pixelsPerSecond: number;
  scrollX: number;
  headerOffset: number;
  phone?: boolean;
  phoneHeight?: number;
}

// Keep the playhead out of React's render cycle: seek/scrub can update its
// position every frame, while the rest of the timeline should remain untouched.
export const Playhead: React.FC<PlayheadProps> = ({
  position: suppliedPosition,
  pixelsPerSecond,
  scrollX,
  headerOffset,
  phone = false,
  phoneHeight = 166,
}) => {
  const playheadRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = playheadRef.current;
    if (!element || phone) return;

    const updatePosition = (position: number) => {
      const pixelPosition = position * pixelsPerSecond - scrollX;
      element.style.display = pixelPosition < 0 ? "none" : "";
      element.style.transform = `translateX(${pixelPosition}px)`;
    };

    if (suppliedPosition !== undefined) {
      updatePosition(suppliedPosition);
      return;
    }

    updatePosition(useTimelineStore.getState().playheadPosition);
    return useTimelineStore.subscribe(
      (state) => state.playheadPosition,
      updatePosition,
    );
  }, [suppliedPosition, pixelsPerSecond, scrollX, phone]);

  if (phone) {
    return <div className="mobile-timeline-playhead" aria-hidden="true" style={{ height: phoneHeight }}><span /></div>;
  }

  const initialPosition = suppliedPosition ?? useTimelineStore.getState().playheadPosition;
  const initialPixelPosition = initialPosition * pixelsPerSecond - scrollX;

  return (
    <div
      ref={playheadRef}
      className="absolute top-0 bottom-0 z-50 pointer-events-none"
      style={{
        left: headerOffset,
        transform: `translateX(${initialPixelPosition}px)`,
        display: initialPixelPosition < 0 ? "none" : undefined,
        willChange: "transform",
      }}
    >
      <div
        className="absolute"
        style={{
          top: 0,
          left: -7,
          width: 15,
          height: 13,
          background: "var(--accent)",
          borderRadius: "3px 3px 0 0",
          clipPath: "polygon(0 0,100% 0,100% 65%,50% 100%,0 65%)",
        }}
      />
      <div
        className="absolute"
        style={{
          top: 0,
          bottom: 0,
          left: 0,
          width: "2px",
          background: "var(--accent)",
        }}
      />
    </div>
  );
};
