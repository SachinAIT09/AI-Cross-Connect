import { useEffect, useRef, useState } from 'react';
import { Upload, X, Satellite, Car, Maximize2, ChevronLeft, ChevronRight } from 'lucide-react';
import { clsx } from 'clsx';
import type { ImageSourceType, PropertyImage } from '../types/assessment';

interface ImageUploadProps {
  images: PropertyImage[];
  onAdd: (image: PropertyImage) => void;
  onRemove: (id: string) => void;
}

const SOURCE_OPTIONS: { value: ImageSourceType; label: string }[] = [
  { value: 'satellite', label: 'Satellite view' },
  { value: 'street_view', label: 'Street view' },
  { value: 'drive_by', label: 'Drive-by photo' },
];

const SOURCE_ICON: Record<ImageSourceType, React.ReactNode> = {
  satellite: <Satellite size={14} />,
  street_view: <Car size={14} />,
  drive_by: <Car size={14} />,
};

/** Enough for satellite + street + a couple of drive-by shots of one parcel. */
const MAX_IMAGES = 8;
const MAX_IMAGE_MB = 10;
const MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024;

export const ImageUpload = ({ images, onAdd, onRemove }: ImageUploadProps) => {
  const [isDragging, setIsDragging] = useState(false);
  const [sourceType, setSourceType] = useState<ImageSourceType>('satellite');
  const [rejectedNames, setRejectedNames] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  /** Index of the image open in the preview, or null when it is closed. */
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  const preview = previewIndex === null ? null : (images[previewIndex] ?? null);

  /*
   * Keyboard is the point of a preview like this: an inspector checking four
   * retrieved tiles should not have to click back and forth. Esc closes,
   * arrows step through. Bound while open only, so it cannot swallow keys the
   * rest of the page wants.
   */
  useEffect(() => {
    if (previewIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewIndex(null);
      if (e.key === 'ArrowRight') setPreviewIndex((i) => (i === null ? i : (i + 1) % images.length));
      if (e.key === 'ArrowLeft') {
        setPreviewIndex((i) => (i === null ? i : (i - 1 + images.length) % images.length));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewIndex, images.length]);

  // An image removed while its preview is open must not leave a dead overlay.
  useEffect(() => {
    if (previewIndex !== null && previewIndex >= images.length) setPreviewIndex(null);
  }, [images.length, previewIndex]);

  /**
   * Non-images used to be dropped on the floor in silence — dragging a PDF in
   * produced no thumbnail and no message, which reads as a broken control
   * rather than a rejected file.
   *
   * Size and count are capped for a concrete reason: every accepted file is
   * held in React state as a base64 data URL (~1.37x the original bytes) and
   * then posted inline to the vision model. A handful of modern phone photos
   * is tens of megabytes of string in memory, a visibly stalled tab, and a
   * request the API rejects outright — which surfaced as a raw SDK error on
   * the processing screen rather than anything a user could act on.
   */
  const processFiles = (files: FileList | File[]) => {
    const list = Array.from(files);
    const rejections: string[] = [];
    const accepted: File[] = [];

    let slots = MAX_IMAGES - images.length;
    for (const file of list) {
      if (!file.type.startsWith('image/')) {
        rejections.push(`${file.name} — not an image`);
      } else if (file.size > MAX_IMAGE_BYTES) {
        rejections.push(`${file.name} — over ${MAX_IMAGE_MB} MB`);
      } else if (slots <= 0) {
        rejections.push(`${file.name} — limit is ${MAX_IMAGES} images`);
      } else {
        accepted.push(file);
        slots -= 1;
      }
    }
    setRejectedNames(rejections);

    accepted.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const dataUrl = e.target?.result;
        // A failed read yields null here; rendering <img src={null}> produced a
        // silently broken tile with no explanation.
        if (typeof dataUrl !== 'string') {
          setRejectedNames((prev) => [...prev, `${file.name} — could not be read`]);
          return;
        }
        onAdd({
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          sourceType,
          dataUrl,
          fileName: file.name,
        });
      };
      // Without this an unreadable file (dropped network share, permission
      // error) failed completely silently.
      reader.onerror = () =>
        setRejectedNames((prev) => [...prev, `${file.name} — could not be read`]);
      reader.readAsDataURL(file);
    });
  };

  return (
    <div className="max-w-2xl mx-auto">
      <label className="block text-sm font-semibold text-soft mb-2">
        Tag new uploads as
      </label>
      <div className="flex gap-2 mb-4">
        {SOURCE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => setSourceType(opt.value)}
            className={clsx(
              'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors',
              sourceType === opt.value
                ? 'bg-blue text-white border-blue'
                : 'bg-surface text-soft border-line-2 hover:border-blue'
            )}
          >
            {SOURCE_ICON[opt.value]}
            {opt.label}
          </button>
        ))}
      </div>

      {/*
        role/tabIndex/onKeyDown, not just onClick. The file input inside is
        display:none, which takes it out of the tab order, so before this the
        drop zone was mouse-only — a keyboard or screen-reader user could not
        attach an image at all, and attaching an image is a prerequisite for
        every downstream step in the product.
      */}
      <div
        role="button"
        tabIndex={0}
        aria-label={`Add property imagery. Up to ${MAX_IMAGES} images, ${MAX_IMAGE_MB} MB each.`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files.length) processFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={clsx(
          'relative border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all card-shadow',
          isDragging
            ? 'border-blue bg-blue/10'
            : 'border-line-2 bg-surface hover:border-blue'
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => e.target.files && processFiles(e.target.files)}
          className="hidden"
        />
        <div className="flex flex-col items-center gap-2 text-muted-dim">
          <Upload size={28} />
          <p className="font-medium text-ink">
            Drop screenshots here, or click to browse
          </p>
          <p className="text-xs text-muted-dim">
            Manually captured Google Maps satellite / street-view screenshots,
            or drive-by field photos. Tagged as "{SOURCE_OPTIONS.find((o) => o.value === sourceType)?.label}".
          </p>
        </div>
      </div>

      {/*
        Each entry now carries its own reason (wrong type / too large / over the
        count limit / unreadable), so the heading must not assert one. It used
        to read "Not an image, so not attached: big.jpg — over 10 MB", telling
        the user their valid JPG was not an image and offering advice that
        could not fix it.
      */}
      {rejectedNames.length > 0 && (
        <p className="searcherror" role="alert" style={{ marginTop: '0.75rem' }}>
          Not attached:{' '}
          {rejectedNames.map((r, i) => (
            <span key={r}>
              {i > 0 && '; '}
              {r}
            </span>
          ))}
          . Up to {MAX_IMAGES} images, {MAX_IMAGE_MB} MB each — PNG, JPG or WebP screenshots of
          satellite or street view are what this expects.
        </p>
      )}

      {images.length > 0 && (
        /*
         * Thumbnails show the WHOLE frame, not a crop.
         *
         * These were 96px tall with `object-cover`, which cropped a 640x640
         * aerial tile down to a letterbox strip — enough to prove an image
         * existed and not nearly enough to see what it was. A retrieval that
         * lands in open water, on the wrong parcel, or on a cloud looks
         * identical to a good one at that size, and the next click starts an
         * assessment on it.
         */
        <div className="imgrid">
          {images.map((img, i) => (
            <figure key={img.id} className="imgthumb">
              <button
                type="button"
                className="imgthumb-btn"
                onClick={() => setPreviewIndex(i)}
                title={`Preview ${img.fileName}`}
              >
                <img src={img.dataUrl} alt={img.fileName} />
                <span className="imgthumb-zoom" aria-hidden="true">
                  <Maximize2 size={14} />
                </span>
                <span className="sr-only">Preview {img.fileName}</span>
              </button>
              <figcaption className="imgthumb-cap">
                {SOURCE_ICON[img.sourceType]}
                {SOURCE_OPTIONS.find((o) => o.value === img.sourceType)?.label}
              </figcaption>
              <button
                type="button"
                onClick={() => onRemove(img.id)}
                className="imgthumb-remove"
                title={`Remove ${img.fileName}`}
              >
                <X size={14} />
                <span className="sr-only">Remove {img.fileName}</span>
              </button>
            </figure>
          ))}
        </div>
      )}

      {/* ------------------------- Full preview ------------------------- */}
      {preview && (
        <div
          className="imgview-scrim"
          onClick={() => setPreviewIndex(null)}
          role="presentation"
        >
          <div
            className="imgview"
            role="dialog"
            aria-modal="true"
            aria-label={`Preview: ${preview.fileName}`}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="imgview-head">
              <div className="imgview-titles">
                <p className="imgview-source">
                  {SOURCE_ICON[preview.sourceType]}
                  {SOURCE_OPTIONS.find((o) => o.value === preview.sourceType)?.label}
                </p>
                {/*
                  The filename carries the provenance the assessment relies on —
                  provider, zoom and ground sample distance for a retrieved
                  tile. It is the difference between "an aerial image" and
                  "Esri World Imagery at 0.22 m per pixel".
                */}
                <p className="imgview-file mono">{preview.fileName}</p>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setPreviewIndex(null)}
              >
                <X size={15} />
                Close
              </button>
            </header>

            <div className="imgview-stage">
              {images.length > 1 && (
                <button
                  type="button"
                  className="imgview-nav is-prev"
                  onClick={() =>
                    setPreviewIndex((i) =>
                      i === null ? i : (i - 1 + images.length) % images.length
                    )
                  }
                  title="Previous image"
                >
                  <ChevronLeft size={20} />
                  <span className="sr-only">Previous image</span>
                </button>
              )}
              <img src={preview.dataUrl} alt={preview.fileName} />
              {images.length > 1 && (
                <button
                  type="button"
                  className="imgview-nav is-next"
                  onClick={() =>
                    setPreviewIndex((i) => (i === null ? i : (i + 1) % images.length))
                  }
                  title="Next image"
                >
                  <ChevronRight size={20} />
                  <span className="sr-only">Next image</span>
                </button>
              )}
            </div>

            <footer className="imgview-foot">
              <span>
                {previewIndex !== null ? previewIndex + 1 : 0} of {images.length}
                {images.length > 1 && ' · use ← → to step through'}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => onRemove(preview.id)}
              >
                <X size={14} />
                Remove this image
              </button>
            </footer>
          </div>
        </div>
      )}

    </div>
  );
};
