import { AlertTriangle, Image as ImageIcon } from 'lucide-react';
import {
  detectTextOverflow,
  ptToScreenPx,
  type DesignerElement,
} from '../../../shared/pageDesignerSchemas.ts';
import type { IllustrationRecord } from '../../types/phase5.ts';

interface ElementRendererProps {
  element: DesignerElement;
  zoom: number;
  illustrationsById?: Map<string, IllustrationRecord>;
  compact?: boolean;
}

export function ElementRenderer({
  element,
  zoom,
  illustrationsById,
  compact = false,
}: ElementRendererProps) {
  const s = element.style ?? {};
  const c = element.content ?? {};
  const px = (pt: number) => ptToScreenPx(pt, zoom);

  const overflow = !compact ? detectTextOverflow(element) : { overflows: false };

  const borderWidth = s.borderWidth ? px(Number(s.borderWidth)) : 0;
  const borderStyle = s.borderStyle ?? (borderWidth > 0 ? 'solid' : 'none');
  const borderColor = s.borderColor ?? '#CFC8B8';

  const baseContainerStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    backgroundColor: s.backgroundColor ?? 'transparent',
    border:
      borderStyle !== 'none' && borderWidth > 0
        ? `${Math.max(0.75, borderWidth)}px ${borderStyle} ${borderColor}`
        : undefined,
    borderRadius: s.borderRadius ? `${px(Number(s.borderRadius))}px` : undefined,
    padding: s.padding ? `${px(Number(s.padding))}px` : undefined,
    opacity: typeof s.opacity === 'number' ? s.opacity : 1,
    overflow: 'hidden',
    position: 'relative',
  };

  const fontStyleObj: React.CSSProperties = {
    fontFamily: s.fontFamily ?? (element.element_type === 'heading' ? 'Fraunces, serif' : 'Plus Jakarta Sans, sans-serif'),
    fontSize: `${Math.max(2, px(Number(s.fontSize ?? (element.element_type === 'heading' ? 22 : 12))))}px`,
    fontWeight: s.fontWeight ?? (element.element_type === 'heading' ? 600 : 400),
    fontStyle: s.fontStyle ?? 'normal',
    color: s.color ?? '#1F1D1A',
    textAlign: s.textAlign ?? 'left',
    lineHeight: s.lineHeight ?? 1.35,
    letterSpacing: typeof s.letterSpacing === 'number' ? `${px(s.letterSpacing)}px` : undefined,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  };

  if (element.element_type === 'background') {
    return (
      <div
        style={{
          ...baseContainerStyle,
          backgroundColor: s.backgroundColor ?? '#FAF7F1',
        }}
      />
    );
  }

  if (element.element_type === 'image') {
    const linked = element.illustration_id
      ? illustrationsById?.get(element.illustration_id)
      : undefined;
    const src =
      linked?.signed_url ||
      linked?.local_preview_url ||
      (typeof c.preview_url === 'string' ? c.preview_url : null);
    const cropScale = Math.max(1, Number(s.cropScale ?? 1));
    const cropX = Number(s.cropX ?? 50);
    const cropY = Number(s.cropY ?? 50);

    return (
      <div style={baseContainerStyle} className="flex items-center justify-center">
        {src ? (
          <img
            src={src}
            alt={String(c.alt ?? c.title ?? 'Illustration')}
            draggable={false}
            style={{
              width: '100%',
              height: '100%',
              objectFit: s.objectFit ?? 'contain',
              objectPosition: `${cropX}% ${cropY}%`,
              transform: cropScale > 1 ? `scale(${cropScale})` : undefined,
              transformOrigin: `${cropX}% ${cropY}%`,
              pointerEvents: 'none',
            }}
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-ink-muted text-center p-2 pointer-events-none">
            <ImageIcon
              style={{ width: Math.max(10, Math.min(36, px(28))), height: Math.max(10, Math.min(36, px(28))) }}
            />
            {!compact && (
              <span
                className="mt-1 leading-tight opacity-80"
                style={{ fontSize: `${Math.max(8, px(10))}px` }}
              >
                {String(c.title ?? 'Illustration slot')}
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  if (element.element_type === 'shape') {
    const kind = s.shapeKind ?? 'rectangle';
    if (kind === 'line') {
      return (
        <div className="w-full h-full flex items-center">
          <div
            style={{
              width: '100%',
              height: `${Math.max(1, px(Number(s.borderWidth ?? 1.5)))}px`,
              backgroundColor: s.borderColor ?? s.lineColor ?? '#1F1D1A',
              opacity: typeof s.opacity === 'number' ? s.opacity : 1,
            }}
          />
        </div>
      );
    }
    return (
      <div
        style={{
          ...baseContainerStyle,
          borderRadius: kind === 'ellipse' ? '9999px' : baseContainerStyle.borderRadius,
        }}
      />
    );
  }

  if (element.element_type === 'writing_lines') {
    const lines = Math.max(1, Math.min(16, Number(c.lines ?? 4)));
    const showMidline = c.showMidline !== false;
    const lineColor = s.lineColor ?? '#7A746A';
    return (
      <div style={baseContainerStyle} className="flex flex-col justify-evenly">
        {Array.from({ length: lines }).map((_, idx) => (
          <div key={idx} className="w-full flex flex-col justify-between" style={{ height: `${100 / lines - 4}%` }}>
            <div style={{ borderTop: `1px solid ${lineColor}` }} />
            {showMidline && (
              <div style={{ borderTop: `1px dashed ${lineColor}`, opacity: 0.55 }} />
            )}
            <div style={{ borderTop: `1px solid ${lineColor}` }} />
          </div>
        ))}
      </div>
    );
  }

  if (element.element_type === 'tracing_letters') {
    const rows = Math.max(1, Math.min(6, Number(c.rows ?? 2)));
    const text = String(c.text ?? 'A  a  A  a');
    const lineColor = s.lineColor ?? '#B5AFA2';
    return (
      <div style={baseContainerStyle} className="flex flex-col justify-evenly">
        {Array.from({ length: rows }).map((_, idx) => (
          <div
            key={idx}
            className="relative flex items-center justify-center w-full"
            style={{
              borderTop: `1px solid ${lineColor}`,
              borderBottom: `1px solid ${lineColor}`,
              padding: `${px(4)}px 0`,
            }}
          >
            <span
              style={{
                ...fontStyleObj,
                letterSpacing: `${px(Number(s.letterSpacing ?? 4))}px`,
                color: 'transparent',
                WebkitTextStroke: `${Math.max(0.5, px(0.9))}px ${s.color ?? '#6F695F'}`,
                textAlign: 'center',
              }}
            >
              {text}
            </span>
          </div>
        ))}
      </div>
    );
  }

  if (element.element_type === 'worksheet_grid') {
    const rows = Math.max(1, Math.min(8, Number(c.rows ?? 3)));
    const cols = Math.max(1, Math.min(8, Number(c.cols ?? 3)));
    const label = typeof c.label === 'string' ? c.label : '';
    const lineColor = s.lineColor ?? '#8B8579';
    return (
      <div style={{ ...baseContainerStyle, display: 'flex', flexDirection: 'column', gap: `${px(4)}px` }}>
        {label && !compact && (
          <div style={{ fontSize: `${Math.max(7, px(9))}px`, color: '#5C574E' }}>{label}</div>
        )}
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
            borderTop: `1px solid ${lineColor}`,
            borderLeft: `1px solid ${lineColor}`,
          }}
        >
          {Array.from({ length: rows * cols }).map((_, idx) => (
            <div
              key={idx}
              style={{
                borderRight: `1px solid ${lineColor}`,
                borderBottom: `1px solid ${lineColor}`,
              }}
            />
          ))}
        </div>
      </div>
    );
  }

  if (element.element_type === 'answer_area') {
    return (
      <div style={baseContainerStyle} className="flex flex-col">
        {!compact && (
          <span
            style={{
              fontSize: `${Math.max(7, px(10))}px`,
              color: '#5C574E',
              fontFamily: 'Plus Jakarta Sans, sans-serif',
            }}
          >
            {String(c.label ?? 'Answer space')}
          </span>
        )}
      </div>
    );
  }

  if (element.element_type === 'matching_activity') {
    const left = Array.isArray(c.left_items) ? (c.left_items as string[]) : ['A', 'B', 'C'];
    const right = Array.isArray(c.right_items) ? (c.right_items as string[]) : ['1', '2', '3'];
    return (
      <div style={baseContainerStyle} className="flex items-stretch justify-between gap-4">
        <div className="flex flex-col justify-evenly w-2/5">
          {left.map((item, idx) => (
            <div key={idx} className="flex items-center justify-between gap-2">
              <span style={{ ...fontStyleObj, textAlign: 'left' }}>{item}</span>
              <span
                className="rounded-full shrink-0"
                style={{
                  width: Math.max(4, px(7)),
                  height: Math.max(4, px(7)),
                  backgroundColor: '#1F1D1A',
                }}
              />
            </div>
          ))}
        </div>
        <div className="flex flex-col justify-evenly w-2/5">
          {right.map((item, idx) => (
            <div key={idx} className="flex items-center justify-between gap-2">
              <span
                className="rounded-full shrink-0"
                style={{
                  width: Math.max(4, px(7)),
                  height: Math.max(4, px(7)),
                  backgroundColor: '#B87D2F',
                }}
              />
              <span style={{ ...fontStyleObj, textAlign: 'right' }}>{item}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (element.element_type === 'qa_block') {
    const items = Array.isArray(c.qa_items)
      ? (c.qa_items as Array<{ q?: string; a?: string }>)
      : [{ q: '1. Question prompt', a: '' }];
    return (
      <div style={baseContainerStyle} className="flex flex-col justify-evenly">
        {items.map((item, idx) => (
          <div key={idx} style={{ marginBottom: `${px(Number(s.paragraphSpacing ?? 8))}px` }}>
            <div style={{ ...fontStyleObj, fontWeight: 600 }}>{item.q}</div>
            {item.a ? (
              <div style={{ ...fontStyleObj, opacity: 0.85, marginTop: `${px(2)}px` }}>{item.a}</div>
            ) : (
              <div
                style={{
                  borderBottom: '1px solid #B5AFA2',
                  height: `${px(18)}px`,
                  marginTop: `${px(4)}px`,
                }}
              />
            )}
          </div>
        ))}
        {overflow.overflows && (
          <div
            className="absolute bottom-0.5 right-0.5 flex items-center gap-0.5 bg-status-err-bg text-status-err border border-status-err/40 rounded px-1"
            style={{ fontSize: '9px' }}
          >
            <AlertTriangle className="w-2.5 h-2.5" />
            Overflow
          </div>
        )}
      </div>
    );
  }

  if (element.element_type === 'vocabulary_list') {
    const entries = Array.isArray(c.entries)
      ? (c.entries as Array<{ word?: string; definition?: string }>)
      : [{ word: 'Word', definition: 'Meaning' }];
    return (
      <div style={baseContainerStyle} className="flex flex-col justify-start">
        {entries.map((entry, idx) => (
          <div key={idx} style={{ marginBottom: `${px(Number(s.paragraphSpacing ?? 10))}px` }}>
            <span style={{ ...fontStyleObj, fontWeight: 700 }}>{entry.word}: </span>
            <span style={fontStyleObj}>{entry.definition}</span>
          </div>
        ))}
        {overflow.overflows && (
          <div
            className="absolute bottom-0.5 right-0.5 flex items-center gap-0.5 bg-status-err-bg text-status-err border border-status-err/40 rounded px-1"
            style={{ fontSize: '9px' }}
          >
            <AlertTriangle className="w-2.5 h-2.5" />
            Overflow
          </div>
        )}
      </div>
    );
  }

  // Text-bearing blocks: text, heading, instruction, caption, page_number, number_label
  const text = String(c.text ?? '');
  const paragraphs = text.split(/\r?\n/);
  const paraGap = typeof s.paragraphSpacing === 'number' ? px(s.paragraphSpacing) : 0;

  return (
    <div style={baseContainerStyle}>
      <div style={fontStyleObj}>
        {paragraphs.map((p, idx) => (
          <div
            key={idx}
            style={{ marginBottom: idx < paragraphs.length - 1 ? `${paraGap}px` : undefined }}
          >
            {p || '\u00A0'}
          </div>
        ))}
      </div>
      {overflow.overflows && (
        <div
          title="Text overflows bounding box. Resize box or shorten copy."
          className="absolute bottom-0.5 right-0.5 flex items-center gap-0.5 bg-status-err-bg text-status-err border border-status-err/40 rounded px-1 pointer-events-none"
          style={{ fontSize: '9px', lineHeight: '14px' }}
        >
          <AlertTriangle className="w-2.5 h-2.5" />
          Overflow
        </div>
      )}
    </div>
  );
}
