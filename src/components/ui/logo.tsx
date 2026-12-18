export function LogoMark({ className }: { className?: string }) {
  return <img src="/icon-512.svg" alt="" className={className} draggable={false} />;
}

/** 完整品牌区（图标 + 名称 + 标志语） */
export function LogoBlock({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark className="h-8 w-8 shrink-0" />
      <span className="flex flex-col leading-none">
        <span className="text-lg font-bold tracking-tight text-foreground">FlowSound</span>
        {!compact && (
          <span className="text-[10px] text-muted-foreground tracking-wide mt-1">让音乐流动起来</span>
        )}
      </span>
    </span>
  );
}
