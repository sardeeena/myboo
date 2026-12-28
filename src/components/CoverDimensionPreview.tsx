import type { KdpComputedGeometry } from '../../shared/kdpSpecs.ts';

interface CoverDimensionPreviewProps {
  geometry: KdpComputedGeometry;
  title: string;
}

/**
 * Deterministic SVG schematic illustrating exact Amazon KDP full-wrap cover geometry:
 * outer bleed/wrap, back cover, barcode safe zone, optional hardcover hinges,
 * spine width & spine-text eligibility, and front cover.
 */
export function CoverDimensionPreview({ geometry, title }: CoverDimensionPreviewProps) {
  if (!geometry.isPrint || !geometry.trim) {
    return (
      <div className="bg-ivory border border-border-hairline rounded-md p-6 text-sm text-ink-secondary">
        eBook format uses a single front cover image rather than a wraparound print cover or spine.
      </div>
    );
  }

  const trimW = geometry.trim.widthIn;
  const trimH = geometry.trim.heightIn;
  const edge = geometry.coverEdgeAllowanceIn;
  const hinge = geometry.hingeWidthIn;
  const spine = Math.max(0.05, geometry.spineWidthIn);

  const totalW = geometry.coverFullWidthIn;
  const totalH = geometry.coverFullHeightIn;

  // Map physical inches to SVG viewBox units preserving exact aspect ratio
  const scale = 36;
  const padX = 28;
  const padY = 34;
  const svgW = totalW * scale + padX * 2;
  const svgH = totalH * scale + padY * 2;

  const backX = padX + edge * scale;
  const leftHingeX = backX + trimW * scale;
  const spineX = leftHingeX + hinge * scale;
  const rightHingeX = spineX + spine * scale;
  const frontX = rightHingeX + hinge * scale;
  const topY = padY + edge * scale;
  const boardH = trimH * scale;
  const boardW = trimW * scale;
  const spineW = spine * scale;
  const hingeW = hinge * scale;

  // Barcode safe zone (2" × 1.2") bottom-right of back cover with 0.25" safe inset
  const barcodeW = Math.min(2.0 * scale, boardW * 0.45);
  const barcodeH = 1.2 * scale;
  const barcodeX = backX + boardW - barcodeW - 0.25 * scale;
  const barcodeY = topY + boardH - barcodeH - 0.25 * scale;

  return (
    <div className="space-y-3">
      <div className="bg-ivory border border-border-hairline rounded-md p-4 overflow-x-auto">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full max-w-[680px] mx-auto block h-auto"
          role="img"
          aria-label={`KDP full wraparound cover diagram: ${geometry.coverFullWidthIn} inches wide by ${geometry.coverFullHeightIn} inches high, spine ${geometry.spineWidthIn} inches`}
        >
          {/* Full wrap / bleed outer boundary */}
          <rect
            x={padX}
            y={padY}
            width={totalW * scale}
            height={totalH * scale}
            fill="#f6eedf"
            stroke="#b47412"
            strokeWidth="1.2"
            strokeDasharray="4 3"
          />

          {/* Top total width dimension label */}
          <text
            x={padX + (totalW * scale) / 2}
            y={padY - 12}
            textAnchor="middle"
            fontSize="11"
            fontFamily="IBM Plex Mono, monospace"
            fill="#4e4942"
          >
            Total Width: {geometry.coverFullWidthIn.toFixed(3)}" ({geometry.coverFullWidthMm.toFixed(1)} mm)
          </text>

          {/* Back cover panel */}
          <rect
            x={backX}
            y={topY}
            width={boardW}
            height={boardH}
            fill="#ffffff"
            stroke="#4e4942"
            strokeWidth="1"
          />
          <text
            x={backX + boardW / 2}
            y={topY + boardH * 0.42}
            textAnchor="middle"
            fontSize="13"
            fontWeight="600"
            fontFamily="Plus Jakarta Sans, sans-serif"
            fill="#4e4942"
          >
            Back Cover
          </text>
          <text
            x={backX + boardW / 2}
            y={topY + boardH * 0.49}
            textAnchor="middle"
            fontSize="10"
            fontFamily="IBM Plex Mono, monospace"
            fill="#6f695f"
          >
            {trimW}" × {trimH}"
          </text>

          {/* Barcode safe area */}
          <rect
            x={barcodeX}
            y={barcodeY}
            width={barcodeW}
            height={barcodeH}
            fill="#f4f0e8"
            stroke="#a66912"
            strokeWidth="0.9"
            strokeDasharray="3 2"
          />
          <text
            x={barcodeX + barcodeW / 2}
            y={barcodeY + barcodeH / 2 + 3}
            textAnchor="middle"
            fontSize="8.5"
            fontFamily="IBM Plex Mono, monospace"
            fill="#8f560e"
          >
            Barcode 2"×1.2"
          </text>

          {/* Optional hardcover hinges */}
          {hinge > 0 && (
            <>
              <rect
                x={leftHingeX}
                y={topY}
                width={hingeW}
                height={boardH}
                fill="#ede7dc"
                stroke="#9e9588"
                strokeWidth="0.7"
              />
              <rect
                x={rightHingeX}
                y={topY}
                width={hingeW}
                height={boardH}
                fill="#ede7dc"
                stroke="#9e9588"
                strokeWidth="0.7"
              />
            </>
          )}

          {/* Spine */}
          <rect
            x={spineX}
            y={topY}
            width={spineW}
            height={boardH}
            fill={geometry.spineTextAllowed ? '#f6eedf' : '#ede7dc'}
            stroke="#a66912"
            strokeWidth="1.2"
          />
          {spineW >= 11 && geometry.spineTextAllowed && (
            <text
              x={spineX + spineW / 2}
              y={topY + boardH / 2}
              textAnchor="middle"
              dominantBaseline="middle"
              transform={`rotate(90 ${spineX + spineW / 2} ${topY + boardH / 2})`}
              fontSize="9"
              fontFamily="Plus Jakarta Sans, sans-serif"
              fill="#6f4e1a"
            >
              {title.length > 26 ? `${title.slice(0, 26)}…` : title}
            </text>
          )}

          {/* Front cover panel */}
          <rect
            x={frontX}
            y={topY}
            width={boardW}
            height={boardH}
            fill="#ffffff"
            stroke="#4e4942"
            strokeWidth="1"
          />
          <text
            x={frontX + boardW / 2}
            y={topY + boardH * 0.42}
            textAnchor="middle"
            fontSize="13"
            fontWeight="600"
            fontFamily="Plus Jakarta Sans, sans-serif"
            fill="#1f1d1a"
          >
            Front Cover
          </text>
          <text
            x={frontX + boardW / 2}
            y={topY + boardH * 0.49}
            textAnchor="middle"
            fontSize="10"
            fontFamily="IBM Plex Mono, monospace"
            fill="#6f695f"
          >
            {trimW}" × {trimH}"
          </text>

          {/* Spine bottom callout */}
          <text
            x={spineX + spineW / 2}
            y={padY + totalH * scale + 18}
            textAnchor="middle"
            fontSize="10.5"
            fontFamily="IBM Plex Mono, monospace"
            fill="#8f560e"
          >
            Spine: {geometry.spineWidthIn.toFixed(3)}" ({geometry.spineWidthMm.toFixed(2)} mm)
          </text>

          {/* Right side height label */}
          <text
            x={padX + totalW * scale + 14}
            y={padY + (totalH * scale) / 2}
            textAnchor="middle"
            dominantBaseline="middle"
            transform={`rotate(90 ${padX + totalW * scale + 14} ${padY + (totalH * scale) / 2})`}
            fontSize="10.5"
            fontFamily="IBM Plex Mono, monospace"
            fill="#4e4942"
          >
            Height: {geometry.coverFullHeightIn.toFixed(3)}"
          </text>
        </svg>
      </div>

      <p className="text-xs text-ink-muted leading-relaxed">
        Dashed amber outer line represents{' '}
        <span className="font-mono tabular-nums">{geometry.coverEdgeAllowanceIn.toFixed(3)}"</span>{' '}
        {geometry.isHardcoverEstimate
          ? `hardcover wrap (with ${geometry.hingeWidthIn.toFixed(3)}" hinges each side of the spine — verify against Amazon KDP's official Print Cover Calculator before final upload).`
          : 'paperback bleed on all four outer edges.'}
      </p>
    </div>
  );
}
