import './seaGaps.css';

/** What the sea layers cannot show right now, so blank water does not read as safe. */
export function SeaGaps({ gaps }: { gaps: readonly string[] }) {
  if (gaps.length === 0) return null;
  return (
    <div className="sea-gaps" role="status" aria-live="polite">
      {gaps.map((gap) => (
        <span key={gap}>{gap}</span>
      ))}
    </div>
  );
}
