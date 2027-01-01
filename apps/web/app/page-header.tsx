type PageHeaderProps = {
  actions?: React.ReactNode;
  children?: React.ReactNode;
  title: string;
};

export function PageHeader({ actions, children, title }: PageHeaderProps) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {children}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </div>
  );
}
