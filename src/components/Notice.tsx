import type { ReactNode } from 'react';

interface NoticeProps {
  title: ReactNode;
  detail?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
}

export const Notice = ({ title, detail, icon, actions }: NoticeProps) => (
  <div className="notice">
    {icon}
    <div>
      <strong>{title}</strong>
      {detail && <div>{detail}</div>}
    </div>
    {actions && <div className="btnrow" style={{ marginLeft: 'auto' }}>{actions}</div>}
  </div>
);
