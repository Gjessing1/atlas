import { tr } from '@atlas/core';
import type { PlaceContent } from '@atlas/core';

/** The Wikipedia "W", on article heads and on every nearby-article row. */
export function WikiBadge() {
  return (
    <span className="wiki-badge" aria-hidden="true">
      W
    </span>
  );
}

/**
 * One article summary as a card shows it: source, a link out, the lead text.
 * Shared by the place card and the satellite card, so an article reads the
 * same whichever thing on the map it is about.
 */
export function PlaceArticle({ article }: { article: PlaceContent }) {
  return (
    <section className="place-card-content">
      <div className="place-card-content-head">
        <strong>
          <WikiBadge />
          {article.source === 'wikipedia' ? 'Wikipedia' : 'Wikivoyage'}
        </strong>
        <a href={article.url} target="_blank" rel="noreferrer">
          {tr('Read article')}
        </a>
      </div>
      <p>{article.extract}</p>
    </section>
  );
}
