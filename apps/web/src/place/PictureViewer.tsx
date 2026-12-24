import { identifyPictureCredit, identifyPictureLabel, type IdentifyPicture, tr } from '@atlas/core';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Glyph } from '../LucideIcon.js';
import { useModalFocus } from '../useModalFocus.js';

/** One picture of an answer over the whole window, with its words and who took it. */
export function PictureViewer({
  pictures,
  index,
  onIndex,
  onClose,
}: {
  pictures: readonly IdentifyPicture[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const dialogRef = useModalFocus<HTMLDivElement>();
  const count = pictures.length;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
      else if (event.key === 'ArrowRight' && index < count - 1) onIndex(index + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, count, onIndex, onClose]);
  const picture = pictures[index];
  if (!picture) return null;
  const credit = identifyPictureCredit(picture);
  // On the body: the card is positioned, and would trap a full-window layer inside itself.
  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="picture-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={tr('Picture')}
      data-testid="picture-viewer"
    >
      <div className="picture-viewer-stage" onClick={onClose}>
        <img
          // Keyed, so the previous picture never stands under the next one's words.
          key={picture.url}
          src={picture.url}
          alt={picture.caption ?? picture.title}
          referrerPolicy="no-referrer"
          // The thumbnail, already on the card, holds the place while the original loads.
          style={{ backgroundImage: `url("${picture.thumbUrl}")` }}
          onClick={(event) => event.stopPropagation()}
        />
      </div>
      <div className="picture-viewer-foot">
        <div className="picture-viewer-words">
          <strong>{picture.title}</strong>
          {picture.caption ? <p>{picture.caption}</p> : null}
          <p>
            {credit ? `${credit} · ` : ''}
            <a href={picture.url} target="_blank" rel="noreferrer">
              {tr('Open original ↗')}
            </a>
          </p>
        </div>
        {count > 1 ? (
          <div className="picture-viewer-steps">
            <button
              type="button"
              aria-label={tr('Previous picture')}
              disabled={index === 0}
              onClick={() => onIndex(index - 1)}
            >
              <Glyph name="chevron-left" size={24} />
            </button>
            <span>{tr('{index} of {count}', { index: index + 1, count })}</span>
            <button
              type="button"
              aria-label={tr('Next picture')}
              disabled={index === count - 1}
              onClick={() => onIndex(index + 1)}
            >
              <Glyph name="chevron-right" size={24} />
            </button>
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="picture-viewer-close"
        aria-label={tr('Close picture')}
        onClick={onClose}
      >
        ✕
      </button>
    </div>,
    document.body,
  );
}

/** The pictures that came with an answer, as thumbnails. Renders nothing without any. */
export function PictureStrip({
  pictures,
  onOpen,
}: {
  pictures: readonly IdentifyPicture[];
  onOpen: (index: number) => void;
}) {
  if (pictures.length === 0) return null;
  return (
    <div className="place-card-photo-strip" data-testid="place-card-pictures">
      {pictures.map((picture, index) => (
        <button
          key={picture.url}
          type="button"
          aria-label={identifyPictureLabel(picture)}
          onClick={() => onOpen(index)}
        >
          <img src={picture.thumbUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
          <span>{picture.day}</span>
        </button>
      ))}
    </div>
  );
}
