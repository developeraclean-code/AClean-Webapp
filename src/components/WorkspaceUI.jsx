import { cs } from "../theme/cs.js";
import "../theme/workspace.css";

// Komponen presentasi: state dan aksi bisnis tetap dikelola masing-masing view.
export function WorkspaceContent({ menu, children }) {
  return <div className="workspace-content" data-menu={menu}>{children}</div>;
}

export function FilterPanel({ title = "Cari & filter", description, onReset, children, className = "" }) {
  return <section className={`workspace-filter ${className}`} aria-label={title}>
    <div className="workspace-filter-heading"><div><h3>{title}</h3>{description && <p>{description}</p>}</div>
      {onReset && <button type="button" className="workspace-reset" onClick={onReset}>Reset filter</button>}
    </div>
    <div className="workspace-filter-controls">{children}</div>
  </section>;
}

export function GroupedTabs({ groups, value, onChange, label = "Navigasi bagian" }) {
  return <nav className="workspace-grouped-tabs" aria-label={label}>
    {groups.map(group => <div className="workspace-tab-group" key={group.label}>
      <span className="workspace-tab-group-label">{group.label}</span>
      <div className="workspace-tab-options">{group.items.map(item => <button type="button" key={item.id}
        aria-pressed={value === item.id} onClick={() => onChange(item.id)}>{item.label}{item.count != null && <span>{item.count}</span>}</button>)}</div>
    </div>)}
  </nav>;
}

export function SectionHeading({ id, title, description, aside }) {
  return <div id={id} data-workspace-section className="workspace-section-heading"><div><h3>{title}</h3>{description && <p>{description}</p>}</div>{aside}</div>;
}

export function SummaryCards({ items, label = "Ringkasan" }) {
  return <section className="workspace-summary" aria-label={label}>{items.map(item => <div key={item.label}>
    <span>{item.label}</span><strong style={{ color: item.color || cs.text }}>{item.value}</strong>{item.note && <small>{item.note}</small>}
  </div>)}</section>;
}
