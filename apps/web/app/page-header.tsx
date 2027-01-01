type PageHeaderProps = {
  actions?: React.ReactNode;
  children?: React.ReactNode;
  tabs?: React.ReactNode;
  title: string;
};

/** The night side of the chart: a band across the page, below the bar on top. */
export function PageHeader({ actions, children, tabs, title }: PageHeaderProps) {
  return (
    <div className="page-header">
      <div className="page-header-row">
        <div className="page-title">
          <h1>{title}</h1>
          {children}
        </div>
        {actions ? <div className="page-actions">{actions}</div> : null}
      </div>
      {tabs}
    </div>
  );
}
