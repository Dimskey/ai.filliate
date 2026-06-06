"use client";

import { useState, useRef } from "react";
import { API_URL } from "@/lib/api";


interface UploadTaskResult {
  taskId: string;
  assignedTo: string;
  image: string;
}

interface UploadResult {
  success: boolean;
  message: string;
  tasks: UploadTaskResult[];
}

export default function UploadPage() {
  const [video, setVideo] = useState<File | null>(null);
  const [images, setImages] = useState<File[]>([]);
  const [prompt, setPrompt] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOverVideo, setDragOverVideo] = useState(false);
  const [dragOverImages, setDragOverImages] = useState(false);

  const videoInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  async function handleSubmit() {
    if (!video || images.length === 0 || !prompt.trim()) {
      setError("Please fill all fields: 1 Video + at least 1 Image + Prompt");
      return;
    }

    setIsUploading(true);
    setError(null);
    setResult(null);

    const formData = new FormData();
    formData.append("video", video);
    images.forEach((img) => formData.append("images", img));
    formData.append("prompt", prompt);

    try {
      const res = await fetch(`${API_URL}/api/upload-batch`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Upload failed");
      } else {
        setResult(data);
        // Reset form
        setVideo(null);
        setImages([]);
        setPrompt("");
      }
    } catch {
      setError("Failed to connect to server. Is backend running?");
    } finally {
      setIsUploading(false);
    }
  }

  function removeImage(index: number) {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }

  return (
    <div className="max-w-4xl animate-fade-in">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold mb-1">Upload Studio</h1>
        <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>
          Upload 1 video + multiple product images. Each image creates a separate task dispatched to a different bot account.
        </p>
      </div>

      {/* Success Result */}
      {result && (
        <div className="app-card p-6 mb-6 animate-slide-in" style={{ borderColor: "var(--color-success)" }}>
          <div className="flex items-center gap-3 mb-3">
            <span className="text-2xl">Success</span>
            <div>
              <h3 className="font-semibold" style={{ color: "var(--color-success)" }}>{result.message}</h3>
              <p className="text-xs" style={{ color: "var(--color-muted)" }}>
                Tasks are being processed. Check Task Monitor for status.
              </p>
            </div>
          </div>
          <div className="space-y-1">
            {result.tasks?.map((t) => (
              <div key={t.taskId} className="flex items-center justify-between py-1.5 px-3 rounded-lg text-xs"
                style={{ background: "var(--color-surface)" }}
              >
                <span>{t.image}</span>
                <span style={{ color: "var(--color-primary-light)" }}>→ {t.assignedTo}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div className="app-card p-4 mb-6 animate-slide-in" style={{ borderColor: "var(--color-danger)" }}>
          <p className="text-sm" style={{ color: "var(--color-danger)" }}>{error}</p>
        </div>
      )}

      {/* Upload Form */}
      <div className="space-y-6">
        {/* Video Upload */}
        <div className="app-card p-6">
          <h2 className="text-base font-semibold mb-1">Master Video</h2>
          <p className="text-xs mb-4" style={{ color: "var(--color-muted)" }}>
            Upload the reference video that will be used for all product variations.
          </p>

          <div
            className={`drop-zone ${dragOverVideo ? "drag-over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragOverVideo(true); }}
            onDragLeave={() => setDragOverVideo(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverVideo(false);
              const file = e.dataTransfer.files[0];
              if (file?.type.startsWith("video/")) setVideo(file);
            }}
            onClick={() => videoInputRef.current?.click()}
          >
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && setVideo(e.target.files[0])}
            />
            {video ? (
              <div className="flex items-center justify-center gap-3">
                <span className="text-3xl">VID</span>
                <div className="text-left">
                  <p className="text-sm font-medium">{video.name}</p>
                  <p className="text-xs" style={{ color: "var(--color-muted)" }}>
                    {(video.size / 1024 / 1024).toFixed(1)} MB · Click to change
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="text-2xl mb-2 font-semibold">Video</div>
                <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>
                  Drag & drop video here, or <span style={{ color: "var(--color-primary-light)" }}>browse</span>
                </p>
                <p className="text-xs mt-1" style={{ color: "var(--color-muted)" }}>MP4, WebM, MOV (max 500MB)</p>
              </>
            )}
          </div>
        </div>

        {/* Images Upload */}
        <div className="app-card p-6">
          <h2 className="text-base font-semibold mb-1">Product Images</h2>
          <p className="text-xs mb-4" style={{ color: "var(--color-muted)" }}>
            Each image = 1 task = 1 output video. Upload multiple images to batch-generate variations.
          </p>

          <div
            className={`drop-zone ${dragOverImages ? "drag-over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragOverImages(true); }}
            onDragLeave={() => setDragOverImages(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverImages(false);
              const newFiles = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
              setImages((prev) => [...prev, ...newFiles]);
            }}
            onClick={() => imageInputRef.current?.click()}
          >
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) setImages((prev) => [...prev, ...Array.from(e.target.files!)]);
              }}
            />
            <div className="text-2xl mb-2 font-semibold">Images</div>
            <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>
              Drag & drop images, or <span style={{ color: "var(--color-primary-light)" }}>browse</span>
            </p>
            <p className="text-xs mt-1" style={{ color: "var(--color-muted)" }}>PNG, JPG, WebP · Select multiple</p>
          </div>

          {/* Image Previews */}
          {images.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 mt-4">
              {images.map((img, i) => (
                <div key={i} className="relative group rounded-xl overflow-hidden" style={{ background: "var(--color-surface)" }}>
                  <img
                    src={URL.createObjectURL(img)}
                    alt={img.name}
                    className="w-full h-24 object-cover"
                  />
                  <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <button
                      className="text-xs px-2 py-1 rounded-lg"
                      style={{ background: "var(--color-danger)", color: "white" }}
                      onClick={(e) => { e.stopPropagation(); removeImage(i); }}
                    >
                      Remove
                    </button>
                  </div>
                  <p className="text-[10px] p-1.5 truncate" style={{ color: "var(--color-muted)" }}>
                    {img.name}
                  </p>
                </div>
              ))}
            </div>
          )}

          {images.length > 0 && (
            <p className="text-xs mt-2" style={{ color: "var(--color-primary-light)" }}>
              {images.length} image(s) selected → will create {images.length} task(s)
            </p>
          )}
        </div>

        {/* Prompt */}
        <div className="app-card p-6">
          <h2 className="text-base font-semibold mb-1">Prompt</h2>
          <p className="text-xs mb-4" style={{ color: "var(--color-muted)" }}>
            The instruction that will be sent to Gemini along with the video and each image.
          </p>
          <textarea
            className="input-field resize-none"
            rows={4}
            placeholder='e.g., "Ganti produk yang ada di video ini dengan gambar produk yang sudah saya upload. Buat terlihat natural dan realistis."'
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </div>

        {/* Summary & Submit */}
        <div className="app-card p-6">
          <h2 className="text-base font-semibold mb-4">Batch Summary</h2>
          <div className="grid grid-cols-3 gap-4 mb-6">
            <div className="text-center p-3 rounded-xl" style={{ background: "var(--color-surface)" }}>
              <p className="text-2xl font-bold">{video ? 1 : 0}</p>
              <p className="text-xs" style={{ color: "var(--color-muted)" }}>Video</p>
            </div>
            <div className="text-center p-3 rounded-xl" style={{ background: "var(--color-surface)" }}>
              <p className="text-2xl font-bold">{images.length}</p>
              <p className="text-xs" style={{ color: "var(--color-muted)" }}>Images</p>
            </div>
            <div className="text-center p-3 rounded-xl" style={{ background: "var(--color-surface)" }}>
              <p className="text-2xl font-bold" style={{ color: "var(--color-primary-light)" }}>{images.length}</p>
              <p className="text-xs" style={{ color: "var(--color-muted)" }}>Tasks to create</p>
            </div>
          </div>

          <button
            className="btn-primary w-full justify-center text-base"
            disabled={!video || images.length === 0 || !prompt.trim() || isUploading}
            onClick={handleSubmit}
          >
            {isUploading ? (
              <>
                <span className="animate-spin">...</span> Dispatching tasks...
              </>
            ) : (
              <>
                Start Automation ({images.length} task{images.length !== 1 ? "s" : ""})
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
