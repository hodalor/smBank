import Modal from './Modal';

/**
 * Shared export column picker — opens only when user clicks Export.
 * columns: [{ key, label }]
 */
export default function ExportColumnsModal({
  open,
  title = 'Export columns',
  columns = [],
  selected = {},
  onToggle,
  onClose,
  onExportCsv,
  onExportPdf,
}) {
  return (
    <Modal open={open} title={title} onClose={onClose} width="min(560px, 100%)">
      <div className="stack">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
          {columns.map((c) => (
            <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                checked={!!selected[c.key]}
                onChange={() => onToggle && onToggle(c.key)}
              />
              <span>{c.label}</span>
            </label>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12, gap: 8 }}>
          {typeof onExportCsv === 'function' && (
            <button type="button" className="btn btn-primary" onClick={onExportCsv}>Export CSV</button>
          )}
          {typeof onExportPdf === 'function' && (
            <button type="button" className="btn" onClick={onExportPdf}>Export PDF</button>
          )}
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}
