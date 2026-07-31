import { useRef, useState } from 'react';
import { Upload, X, Satellite, Car } from 'lucide-react';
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
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 gap-3">
          {images.map((img) => (
            <div
              key={img.id}
              className="relative group rounded-xl overflow-hidden border border-line-2 bg-surface-2"
            >
              <img src={img.dataUrl} alt={img.fileName} className="w-full h-24 object-cover" />
              <div className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[10px] px-2 py-1 flex items-center gap-1">
                {SOURCE_ICON[img.sourceType]}
                {SOURCE_OPTIONS.find((o) => o.value === img.sourceType)?.label}
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(img.id);
                }}
                className="absolute top-1 right-1 bg-surface-2 rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
