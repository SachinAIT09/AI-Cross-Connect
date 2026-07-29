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

export const ImageUpload = ({ images, onAdd, onRemove }: ImageUploadProps) => {
  const [isDragging, setIsDragging] = useState(false);
  const [sourceType, setSourceType] = useState<ImageSourceType>('satellite');
  const [rejectedNames, setRejectedNames] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  /**
   * Non-images used to be dropped on the floor in silence — dragging a PDF in
   * produced no thumbnail and no message, which reads as a broken control
   * rather than a rejected file.
   */
  const processFiles = (files: FileList | File[]) => {
    const list = Array.from(files);
    const rejected = list.filter((f) => !f.type.startsWith('image/'));
    setRejectedNames(rejected.map((f) => f.name));

    list.forEach((file) => {
      if (!file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        const dataUrl = e.target?.result as string;
        onAdd({
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          sourceType,
          dataUrl,
          fileName: file.name,
        });
      };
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

      <div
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

      {rejectedNames.length > 0 && (
        <p className="searcherror" style={{ marginTop: '0.75rem' }}>
          Not an image, so not attached: {rejectedNames.join(', ')}. Use PNG, JPG or WebP —
          screenshots of satellite or street view are what this expects.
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
