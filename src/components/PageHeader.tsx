import type { ReactNode } from "react";

interface Props {
  title: string;
  desc?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** 页面统一标题区：标题 + 说明 + 右侧操作区，保证跨页视觉基线一致 */
export default function PageHeader({
  title,
  desc,
  actions,
  className = "",
}: Props) {
  return (
    <header className={`page-header ${className}`.trim()}>
      <div>
        <h1 className="page-header__title">{title}</h1>
        {desc && <p className="page-header__desc">{desc}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </header>
  );
}
