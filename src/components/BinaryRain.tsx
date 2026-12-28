import { useEffect, useRef } from "react";

export function BinaryRain() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    let frame = 0;
    let columns = 0;
    let drops: number[] = [];
    const glyphs = "01";

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * ratio);
      canvas.height = Math.floor(window.innerHeight * ratio);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      columns = Math.ceil(window.innerWidth / 18);
      drops = Array.from({ length: columns }, () => Math.random() * -40);
    };

    const draw = () => {
      context.fillStyle = "rgba(6, 16, 24, 0.18)";
      context.fillRect(0, 0, window.innerWidth, window.innerHeight);
      context.font = "14px 'IBM Plex Mono', monospace";
      for (let i = 0; i < columns; i += 1) {
        const text = glyphs[Math.floor(Math.random() * glyphs.length)];
        const x = i * 18;
        const y = drops[i] * 18;
        context.fillStyle = i % 7 === 0 ? "rgba(122, 167, 255, 0.55)" : "rgba(61, 255, 197, 0.38)";
        context.fillText(text, x, y);
        if (y > window.innerHeight && Math.random() > 0.975) drops[i] = 0;
        drops[i] += 0.65;
      }
      frame = window.requestAnimationFrame(draw);
    };

    resize();
    window.addEventListener("resize", resize);
    frame = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={ref} className="binary-rain" aria-hidden="true" />;
}
