import { useTransferStatus, type TransferMonitor } from '@atlas/app-hooks';

/** The import or export under way: what it is reading, how far along, and Cancel. */
export function TransferProgress({ transfer }: { transfer: TransferMonitor }) {
  const status = useTransferStatus(transfer);
  if (!status) return null;
  const what = status.kind === 'import' ? 'Import' : 'Export';
  return (
    <div className="transfer-progress">
      <span className="transfer-label" title={status.label}>
        {status.label}
      </span>
      <progress aria-label={`${what} progress`} value={status.fraction} max={1} />
      <button type="button" onClick={transfer.cancel} disabled={!status.cancellable}>
        Cancel
      </button>
    </div>
  );
}
