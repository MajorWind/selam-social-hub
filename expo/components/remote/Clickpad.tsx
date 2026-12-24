import { useRef, useState } from "react";
import { type GestureResponderEvent, View } from "react-native";

import { tick } from "@/lib/haptics";
import { clickToKey, type RemoteKey, SWIPE_REPEAT, swipeToKey } from "@/lib/remote";
import { cn } from "@/lib/utils";

const DOTS: { key: RemoteKey; className: string }[] = [
  { key: "up", className: "top-[14px] self-center" },
  { key: "down", className: "bottom-[14px] self-center" },
  { key: "left", className: "left-[14px] top-1/2 -mt-[3px]" },
  { key: "right", className: "right-[14px] top-1/2 -mt-[3px]" },
];

/** The black glass clickpad: swipe to move, click the ring to step, click the middle to select. */
export function Clickpad({ size, onKey }: { size: number; onKey: (key: RemoteKey) => void }) {
  const start = useRef({ pageX: 0, pageY: 0, x: 0, y: 0, steps: 0 });
  const [lit, setLit] = useState<RemoteKey | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function fire(key: RemoteKey) {
    tick();
    setLit(key);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setLit(undefined), 220);
    onKey(key);
  }

  function onGrant(e: GestureResponderEvent) {
    const { pageX, pageY, locationX, locationY } = e.nativeEvent;
    start.current = { pageX, pageY, x: locationX, y: locationY, steps: 0 };
  }

  // The focus moves while the finger is still sliding: one step per stretch travelled, not one per swipe.
  function onMove(e: GestureResponderEvent) {
    const { pageX, pageY } = e.nativeEvent;
    const from = start.current;
    const key = swipeToKey(pageX - from.pageX, pageY - from.pageY, from.steps > 0 ? SWIPE_REPEAT : undefined);
    if (!key) return;
    start.current = { ...from, pageX, pageY, steps: from.steps + 1 };
    fire(key);
  }

  function onRelease(e: GestureResponderEvent) {
    if (start.current.steps > 0) return;
    fire(clickToKey(start.current.x, start.current.y, size));
  }

  const inner = Math.round(size * 0.56);

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Dokunmatik alan"
      accessibilityHint="Kaydırarak gezin, ortaya dokunarak seç"
      accessibilityActions={[
        { name: "activate", label: "Seç" },
        { name: "increment", label: "Sağ" },
        { name: "decrement", label: "Sol" },
      ]}
      onAccessibilityAction={(e) => {
        const name = e.nativeEvent.actionName;
        fire(name === "increment" ? "right" : name === "decrement" ? "left" : "select");
      }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={onGrant}
      onResponderMove={onMove}
      onResponderRelease={onRelease}
      className="items-center justify-center rounded-full bg-glass"
      style={{ width: size, height: size }}
    >
      <View pointerEvents="none" className="absolute inset-0">
        {DOTS.map((dot) => (
          <View
            key={dot.key}
            className={cn(
              "absolute h-[6px] w-[6px] rounded-full",
              lit === dot.key ? "bg-foreground" : "bg-muted-foreground/50",
              dot.className,
            )}
          />
        ))}
      </View>
      <View
        pointerEvents="none"
        className={cn("rounded-full border-hairline border-glass-raised", lit === "select" ? "bg-glass-raised" : "bg-glass-raised/60")}
        style={{ width: inner, height: inner }}
      />
    </View>
  );
}
