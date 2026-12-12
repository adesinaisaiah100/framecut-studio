import { Download, Film, Flag, Scissors, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecordedTake } from '../types/studio';
import { formatBytes, formatDurationShort } from '../utils/framing';

interface TakesLibraryModalProps {
  takes: RecordedTake[];
  ffmpegAvailable: boolean;
  onClose: () => void;
  onDeleteTake: (id: string) => void;
  onUpdateTake: (take: RecordedTake) => void;
}

export function TakesLibraryModal({
  takes,
  ffmpegAvailable,
  onClose,
  onDeleteTake,
  onUpdateTake,
}: TakesLibraryModalProps) {
  const [selectedId, setSelectedId] = useState<string>(takes[0]?.id ?? '');
  const [exportingMp4, setExportingMp4] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const selected = useMemo(
    () => takes.find((t) => t.id === selectedId) ?? takes[0] ?? null,
    [takes, selectedId],
  );

  const [blobState, setBlobState] = useState<{ id: string; url: string } | null>(null);

  useEffect(() => {
    if (!selected) return;
    const url = URL.createObjectURL(selected.blob);
    const id = selected.id;
    const raf = requestAnimationFrame(() => setBlobState({ id, url }));
    return () => {
      cancelAnimationFrame(raf);
      URL.revokeObjectURL(url);
    };
  }, [selected]);

  const videoUrl = selected && blobState?.id === selected.id ? blobState.url : null;

  const handleDownloadWebm = () => {
    if (!selected || !videoUrl) return;
    const a = document.createElement('a');
    a.href = videoUrl;
    a.download = `${selected.title.replace(/[^a-z0-9-_]/gi, '-').toLowerCase()}.webm`;
    a.click();
  };

  const handleExportMp4 = async () => {
    if (!selected) return;
    setExportingMp4(true);
    setExportError(null);
    try {
      const form = new FormData();
      form.append('video', selected.blob, 'take.webm');
      form.append('trimStart', String(selected.trimStartSec));
      form.append('trimEnd', String(selected.trimEndSec));

      const res = await fetch('/api/export/mp4', {
        method: 'POST',
        body: form,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: 'Export failed' }));
        throw new Error(body.error || 'FFmpeg MP4 export failed');
      }

      const mp4Blob = await res.blob();
      const url = URL.createObjectURL(mp4Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selected.title.replace(/[^a-z0-9-_]/gi, '-').toLowerCase()}.mp4`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'MP4 export failed');
    } finally {
      setExportingMp4(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Takes Library & Trimmer"
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Film size={17} color="#e5a93c" />
            <h2 className="modal-title">Takes Library &amp; Trimmer</h2>
            <span className="section-meta">{takes.length} saved locally</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {takes.length === 0 ? (
            <div
              style={{
                padding: '56px 20px',
                textAlign: 'center',
                color: 'var(--text-secondary)',
              }}
            >
              <Film size={32} style={{ opacity: 0.4, marginBottom: 10 }} />
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>
                No takes recorded yet
              </div>
              <p style={{ margin: '6px 0 0', fontSize: 13 }}>
                Hit <strong>Start Recording</strong> in the transport dock to capture a full-screen
                or cutout video. All takes persist locally in your browser.
              </p>
            </div>
          ) : (
            <div className="takes-layout">
              {/* Takes Sidebar */}
              <div className="takes-list">
                {takes.map((take) => (
                  <button
                    key={take.id}
                    type="button"
                    className={`take-item ${selected?.id === take.id ? 'active' : ''}`}
                    onClick={() => setSelectedId(take.id)}
                  >
                    <img
                      className="take-thumb"
                      src={take.thumbnailDataUrl}
                      alt={take.title}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: 12.5,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {take.title}
                      </div>
                      <div className="section-meta" style={{ marginTop: 3 }}>
                        {formatDurationShort(take.durationSec)} · {take.aspectPreset} ·{' '}
                        {formatBytes(take.sizeBytes)}
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              {/* Active Take Player & Trimmer */}
              {selected && videoUrl && (
                <div className="take-player-box">
                  <video
                    ref={videoRef}
                    key={selected.id}
                    src={videoUrl}
                    controls
                    className="take-video"
                  />

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <input
                      className="field-input"
                      value={selected.title}
                      onChange={(e) =>
                        onUpdateTake({ ...selected, title: e.target.value })
                      }
                      aria-label="Take title"
                    />
                    <button
                      type="button"
                      className="icon-btn danger"
                      title="Delete take"
                      onClick={() => onDeleteTake(selected.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  {/* Trim In / Out Controls */}
                  <div className="trim-bar-wrap">
                    <div className="section-header">
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 12,
                          fontWeight: 600,
                        }}
                      >
                        <Scissors size={13} color="#e5a93c" />
                        Trim In / Out
                      </span>
                      <span className="section-meta">
                        {formatDurationShort(selected.trimStartSec)} →{' '}
                        {formatDurationShort(selected.trimEndSec)} (
                        {formatDurationShort(
                          Math.max(0, selected.trimEndSec - selected.trimStartSec),
                        )}
                        )
                      </span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                      <div className="slider-row">
                        <span className="slider-hint">Start ({selected.trimStartSec.toFixed(1)}s)</span>
                        <input
                          type="range"
                          className="studio-slider"
                          min={0}
                          max={Math.max(0.1, selected.trimEndSec - 0.2)}
                          step={0.1}
                          value={selected.trimStartSec}
                          onChange={(e) => {
                            const nextStart = Number(e.target.value);
                            onUpdateTake({ ...selected, trimStartSec: nextStart });
                            if (videoRef.current) videoRef.current.currentTime = nextStart;
                          }}
                        />
                      </div>

                      <div className="slider-row">
                        <span className="slider-hint">End ({selected.trimEndSec.toFixed(1)}s)</span>
                        <input
                          type="range"
                          className="studio-slider"
                          min={Math.min(selected.durationSec, selected.trimStartSec + 0.2)}
                          max={Math.max(0.2, selected.durationSec)}
                          step={0.1}
                          value={selected.trimEndSec}
                          onChange={(e) => {
                            const nextEnd = Number(e.target.value);
                            onUpdateTake({ ...selected, trimEndSec: nextEnd });
                            if (videoRef.current) videoRef.current.currentTime = nextEnd;
                          }}
                        />
                      </div>
                    </div>

                    {selected.markers.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                        {selected.markers.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className="style-chip"
                            onClick={() => {
                              if (videoRef.current) videoRef.current.currentTime = m.timeSec;
                            }}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          >
                            <Flag size={10} color="#e5a93c" />
                            {m.label} ({formatDurationShort(m.timeSec)})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {exportError && (
                    <div style={{ fontSize: 12, color: '#ff8a80' }}>{exportError}</div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={handleDownloadWebm}
                    >
                      <Download size={14} />
                      <span>Download WebM</span>
                    </button>

                    <button
                      id="btn-export-mp4"
                      type="button"
                      className="primary-btn"
                      disabled={exportingMp4 || !ffmpegAvailable}
                      onClick={handleExportMp4}
                      title={
                        ffmpegAvailable
                          ? 'Transcode & trim to broadcast H.264 MP4 via FFmpeg'
                          : 'FFmpeg backend unavailable'
                      }
                    >
                      <Download size={14} />
                      <span>
                        {exportingMp4
                          ? 'Rendering MP4…'
                          : 'Export Trimmed MP4 (H.264)'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
