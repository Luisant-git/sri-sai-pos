import { useRef, useState } from 'react';
import { Image as ImageIcon, Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../services/api';

const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

interface ProductImageUploadProps {
  value?: string | null;
  onChange: (url: string) => void;
  onUploadingChange?: (uploading: boolean) => void;
}

export const ProductImageUpload = ({
  value,
  onChange,
  onUploadingChange,
}: ProductImageUploadProps) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!ALLOWED_TYPES.includes(file.type)) {
      toast.error('Please upload a JPG, PNG, WEBP, or GIF image.');
      return;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      toast.error('Image size must be 5 MB or less.');
      return;
    }

    const formData = new FormData();
    formData.append('image', file);

    setIsUploading(true);
    onUploadingChange?.(true);
    const toastId = toast.loading('Uploading product image...');
    try {
      const response = await api.post('/products/upload-image', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      onChange(response.data.url);
      toast.success('Product image uploaded!', { id: toastId });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to upload product image.', { id: toastId });
    } finally {
      setIsUploading(false);
      onUploadingChange?.(false);
    }
  };

  return (
    <div>
      <label className="block text-[12px] font-bold text-[#1F2937] mb-1">
        Product Image <span className="text-gray-400 font-normal">(Optional)</span>
      </label>
      <div className="flex items-center gap-3 p-2.5 border border-dashed border-[#CBD5E1] rounded bg-[#F8FAFC]">
        {value ? (
          <div className="relative shrink-0">
            <img
              src={value}
              alt="Product"
              className="w-14 h-14 object-cover rounded border border-[#E2E8F0] bg-white"
            />
            <button
              type="button"
              onClick={() => onChange('')}
              title="Remove image"
              className="absolute -top-1.5 -right-1.5 bg-red-500 hover:bg-red-600 text-white rounded-full p-0.5 shadow"
            >
              <X size={12} />
            </button>
          </div>
        ) : (
          <div className="w-14 h-14 rounded border border-[#E2E8F0] bg-white flex items-center justify-center text-gray-400 shrink-0">
            <ImageIcon size={20} />
          </div>
        )}

        <div className="flex-1 min-w-0">
          <button
            type="button"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#2563EB] font-bold text-[12px] border border-[#BFDBFE] transition-colors disabled:opacity-50"
          >
            <Upload size={13} />
            {isUploading ? 'Uploading...' : value ? 'Change Image' : 'Upload Image'}
          </button>
          <p className="text-[11px] text-gray-500 mt-1">JPG, PNG, WEBP or GIF (max 5 MB)</p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>
    </div>
  );
};

export const ProductImageThumb = ({
  src,
  name,
  onClick,
}: {
  src?: string | null;
  name: string;
  onClick?: () => void;
}) => {
  if (!src) {
    return (
      <div className="w-9 h-9 mx-auto rounded border border-gray-200 bg-gray-50 flex items-center justify-center text-gray-300">
        <ImageIcon size={14} />
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="mx-auto block rounded border border-gray-200 overflow-hidden hover:ring-2 hover:ring-blue-400 transition-all"
      title={`View ${name}`}
    >
      <img src={src} alt={name} className="w-9 h-9 object-cover bg-white" />
    </button>
  );
};
