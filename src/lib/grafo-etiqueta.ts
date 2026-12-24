// Etiqueta del nodo resaltado con los colores del tema (la de Sigma es siempre un recuadro blanco).
export function drawHover(dark: boolean, accent: string) {
  return (ctx: CanvasRenderingContext2D, data: { x: number; y: number; size: number; label?: string | null }, settings: { labelSize: number; labelFont: string }) => {
    const size = settings.labelSize;
    ctx.font = `600 ${size}px ${settings.labelFont}`;
    const w = data.label ? ctx.measureText(data.label).width + 10 : 0;
    ctx.fillStyle = dark ? "#0a1646" : "#ffffff";
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(data.x, data.y, data.size + 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (!data.label) return;
    const x = data.x + data.size + 4;
    const y = data.y - size / 2 - 4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, size + 8, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = dark ? "#eef3fb" : "#0f1b2a";
    ctx.fillText(data.label, x + 5, data.y + size / 3);
  };
}
