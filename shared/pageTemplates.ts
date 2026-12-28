import {
  roundPt,
  type PageElementInput,
  type PageGeometryPt,
} from './pageDesignerSchemas.ts';

export type BuiltinTemplateKey =
  | 'full_page_illustration'
  | 'title_page'
  | 'text_and_illustration'
  | 'two_column'
  | 'worksheet'
  | 'tracing_activity'
  | 'coloring_page'
  | 'vocabulary_page'
  | 'question_and_answer'
  | 'matching_activity'
  | 'custom_layout';

export interface BuiltinPageTemplate {
  key: BuiltinTemplateKey;
  name: string;
  pageType: string;
  description: string;
  buildElements: (geom: PageGeometryPt, pageNumber: number) => PageElementInput[];
}

function baseEl(
  partial: Partial<PageElementInput> & Pick<PageElementInput, 'element_type' | 'x' | 'y' | 'width' | 'height'>,
): PageElementInput {
  return {
    name: '',
    z_index: 0,
    rotation: 0,
    content: {},
    style: {},
    locked: false,
    visible: true,
    provenance: 'human_created',
    ...partial,
  };
}

function footerPageNum(geom: PageGeometryPt, pageNumber: number, z: number): PageElementInput {
  const s = geom.safeRectPt;
  return baseEl({
    element_type: 'page_number',
    name: 'Page Number',
    z_index: z,
    x: roundPt(s.x + s.width / 2 - 28),
    y: roundPt(s.y + s.height - 22),
    width: 56,
    height: 20,
    content: { text: String(pageNumber), auto_number: true },
    style: {
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 10,
      color: '#5C574E',
      textAlign: 'center',
      padding: 2,
    },
  });
}

export const BUILTIN_PAGE_TEMPLATES: BuiltinPageTemplate[] = [
  {
    key: 'full_page_illustration',
    name: 'Full-Page Illustration',
    pageType: 'storybook',
    description: 'Bleed-aware full-page illustration frame with optional caption strip and page number.',
    buildElements: (geom, pageNumber) => {
      const s = geom.safeRectPt;
      return [
        baseEl({
          element_type: 'image',
          name: 'Full-Page Illustration Slot',
          z_index: 0,
          x: -geom.bleedPt,
          y: -geom.bleedPt,
          width: geom.pdfWidthPt,
          height: geom.pdfHeightPt,
          content: {
            title: 'Insert full-page illustration',
            alt: 'Full-page illustration',
            placement_mode: 'full_page',
            preserve_aspect_ratio: true,
          },
          style: {
            objectFit: 'cover',
            backgroundColor: '#F3EFE6',
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: '#CFC8B8',
          },
        }),
        baseEl({
          element_type: 'caption',
          name: 'Illustration Caption',
          z_index: 1,
          x: s.x,
          y: roundPt(s.y + s.height - 70),
          width: s.width,
          height: 44,
          content: { text: 'Add a short story line or caption here.' },
          style: {
            fontFamily: 'Fraunces',
            fontSize: 15,
            color: '#1F1D1A',
            backgroundColor: '#FFFDF8E6',
            textAlign: 'center',
            padding: 8,
            borderRadius: 6,
            lineHeight: 1.35,
          },
        }),
        footerPageNum(geom, pageNumber, 2),
      ];
    },
  },
  {
    key: 'title_page',
    name: 'Title Page',
    pageType: 'front_matter',
    description: 'Centered book title, subtitle, author/imprint block, and decorative spot art.',
    buildElements: (geom) => {
      const s = geom.safeRectPt;
      return [
        baseEl({
          element_type: 'shape',
          name: 'Decorative Border Frame',
          z_index: 0,
          x: roundPt(s.x + 8),
          y: roundPt(s.y + 8),
          width: roundPt(s.width - 16),
          height: roundPt(s.height - 16),
          content: {},
          style: {
            shapeKind: 'rounded_rect',
            backgroundColor: 'transparent',
            borderColor: '#B87D2F',
            borderWidth: 1.5,
            borderStyle: 'solid',
            borderRadius: 12,
          },
        }),
        baseEl({
          element_type: 'heading',
          name: 'Book Title',
          z_index: 1,
          x: roundPt(s.x + 28),
          y: roundPt(s.y + s.height * 0.2),
          width: roundPt(s.width - 56),
          height: 110,
          content: { text: 'My Wonderful Book Title' },
          style: {
            fontFamily: 'Fraunces',
            fontSize: 34,
            fontWeight: '600',
            color: '#1F1D1A',
            textAlign: 'center',
            lineHeight: 1.15,
            padding: 8,
          },
        }),
        baseEl({
          element_type: 'text',
          name: 'Subtitle',
          z_index: 2,
          x: roundPt(s.x + 48),
          y: roundPt(s.y + s.height * 0.37),
          width: roundPt(s.width - 96),
          height: 56,
          content: { text: 'A joyful workbook for curious young learners' },
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 15,
            fontStyle: 'italic',
            color: '#5C574E',
            textAlign: 'center',
            lineHeight: 1.4,
            padding: 4,
          },
        }),
        baseEl({
          element_type: 'image',
          name: 'Title Spot Illustration',
          z_index: 3,
          x: roundPt(s.x + s.width / 2 - 90),
          y: roundPt(s.y + s.height * 0.48),
          width: 180,
          height: 160,
          content: { title: 'Optional spot art', placement_mode: 'character_spot' },
          style: {
            objectFit: 'contain',
            backgroundColor: '#F6F2EA',
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: '#CFC8B8',
            borderRadius: 10,
          },
        }),
        baseEl({
          element_type: 'text',
          name: 'Author & Imprint',
          z_index: 4,
          x: roundPt(s.x + 40),
          y: roundPt(s.y + s.height - 96),
          width: roundPt(s.width - 80),
          height: 54,
          content: { text: 'By Author Name\nMyBoo Publishing' },
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 12,
            color: '#4A453D',
            textAlign: 'center',
            lineHeight: 1.5,
            paragraphSpacing: 6,
            padding: 4,
          },
        }),
      ];
    },
  },
  {
    key: 'text_and_illustration',
    name: 'Text & Illustration',
    pageType: 'storybook',
    description: 'Balanced split page with editable story copy above and standalone illustration below.',
    buildElements: (geom, pageNumber) => {
      const s = geom.safeRectPt;
      const illH = roundPt(s.height * 0.5);
      return [
        baseEl({
          element_type: 'heading',
          name: 'Page Heading',
          z_index: 0,
          x: s.x,
          y: s.y,
          width: s.width,
          height: 44,
          content: { text: 'A Sunny Morning in the Woods' },
          style: {
            fontFamily: 'Fraunces',
            fontSize: 22,
            fontWeight: '600',
            color: '#1F1D1A',
            textAlign: 'left',
            padding: 4,
          },
        }),
        baseEl({
          element_type: 'text',
          name: 'Story Copy',
          z_index: 1,
          x: s.x,
          y: roundPt(s.y + 52),
          width: s.width,
          height: roundPt(s.height * 0.3),
          content: {
            text: 'Once upon a time, little feet hurried down the mossy trail to discover three bright pinecones hidden beneath the tall oak tree.',
          },
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 14,
            color: '#1F1D1A',
            lineHeight: 1.5,
            paragraphSpacing: 8,
            padding: 6,
          },
        }),
        baseEl({
          element_type: 'image',
          name: 'Illustration Frame',
          z_index: 2,
          x: s.x,
          y: roundPt(s.y + s.height - illH - 30),
          width: s.width,
          height: illH,
          content: { title: 'Insert illustration', placement_mode: 'half_page' },
          style: {
            objectFit: 'contain',
            backgroundColor: '#F6F2EA',
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: '#CFC8B8',
            borderRadius: 8,
          },
        }),
        footerPageNum(geom, pageNumber, 3),
      ];
    },
  },
  {
    key: 'two_column',
    name: 'Two-Column Layout',
    pageType: 'educational',
    description: 'Clean header followed by two balanced content columns inside safe margins.',
    buildElements: (geom, pageNumber) => {
      const s = geom.safeRectPt;
      const gap = 18;
      const colW = roundPt((s.width - gap) / 2);
      const bodyH = roundPt(s.height - 96);
      return [
        baseEl({
          element_type: 'heading',
          name: 'Two-Column Title',
          z_index: 0,
          x: s.x,
          y: s.y,
          width: s.width,
          height: 44,
          content: { text: 'Compare & Learn' },
          style: { fontFamily: 'Fraunces', fontSize: 22, fontWeight: '600', color: '#1F1D1A', padding: 4 },
        }),
        baseEl({
          element_type: 'text',
          name: 'Left Column',
          z_index: 1,
          x: s.x,
          y: roundPt(s.y + 56),
          width: colW,
          height: bodyH,
          content: { text: 'Column 1: Introduce the main concept, key example, or short reading passage here.' },
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 12,
            color: '#1F1D1A',
            backgroundColor: '#FAF7F1',
            borderWidth: 1,
            borderStyle: 'solid',
            borderColor: '#E5DEC9',
            borderRadius: 6,
            padding: 12,
            lineHeight: 1.5,
          },
        }),
        baseEl({
          element_type: 'text',
          name: 'Right Column',
          z_index: 2,
          x: roundPt(s.x + colW + gap),
          y: roundPt(s.y + 56),
          width: colW,
          height: bodyH,
          content: { text: 'Column 2: Add follow-up examples, tips for parents, or practice prompts here.' },
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 12,
            color: '#1F1D1A',
            backgroundColor: '#FAF7F1',
            borderWidth: 1,
            borderStyle: 'solid',
            borderColor: '#E5DEC9',
            borderRadius: 6,
            padding: 12,
            lineHeight: 1.5,
          },
        }),
        footerPageNum(geom, pageNumber, 3),
      ];
    },
  },
  {
    key: 'worksheet',
    name: 'Worksheet',
    pageType: 'workbook',
    description: 'Header, directions strip, practice grid, writing lines, and answer area.',
    buildElements: (geom, pageNumber) => {
      const s = geom.safeRectPt;
      return [
        baseEl({
          element_type: 'heading',
          name: 'Worksheet Title',
          z_index: 0,
          x: s.x,
          y: s.y,
          width: roundPt(s.width - 70),
          height: 38,
          content: { text: 'Practice Worksheet' },
          style: { fontFamily: 'Fraunces', fontSize: 22, fontWeight: '600', color: '#1F1D1A', padding: 4 },
        }),
        baseEl({
          element_type: 'number_label',
          name: 'Activity Badge',
          z_index: 1,
          x: roundPt(s.x + s.width - 56),
          y: s.y,
          width: 56,
          height: 36,
          content: { text: `#${pageNumber}` },
          style: {
            fontFamily: 'IBM Plex Mono',
            fontSize: 13,
            fontWeight: '600',
            color: '#1F1D1A',
            backgroundColor: '#F3EFE6',
            borderWidth: 1,
            borderColor: '#CFC8B8',
            borderStyle: 'solid',
            borderRadius: 6,
            textAlign: 'center',
            padding: 8,
          },
        }),
        baseEl({
          element_type: 'instruction',
          name: 'Directions',
          z_index: 2,
          x: s.x,
          y: roundPt(s.y + 46),
          width: s.width,
          height: 44,
          content: { text: 'Directions: Complete each box below, then write your answer neatly on the lines.' },
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 12,
            fontWeight: '500',
            color: '#1F1D1A',
            backgroundColor: '#FAF7F1',
            borderWidth: 1,
            borderStyle: 'solid',
            borderColor: '#E5DEC9',
            borderRadius: 6,
            padding: 8,
            lineHeight: 1.4,
          },
        }),
        baseEl({
          element_type: 'worksheet_grid',
          name: 'Practice Grid',
          z_index: 3,
          x: s.x,
          y: roundPt(s.y + 104),
          width: s.width,
          height: roundPt(s.height * 0.42),
          content: { rows: 3, cols: 3, label: 'Draw or solve in each square' },
          style: { borderColor: '#3A3732', borderWidth: 1, lineColor: '#8B8579' },
        }),
        baseEl({
          element_type: 'writing_lines',
          name: 'Writing Lines',
          z_index: 4,
          x: s.x,
          y: roundPt(s.y + 118 + s.height * 0.42),
          width: s.width,
          height: roundPt(s.height * 0.24),
          content: { lines: 4, showMidline: true },
          style: { lineColor: '#7A746A' },
        }),
        footerPageNum(geom, pageNumber, 5),
      ];
    },
  },
  {
    key: 'tracing_activity',
    name: 'Tracing Activity',
    pageType: 'tracing',
    description: 'Large model letter/word display with dotted tracing rows and independent practice lines.',
    buildElements: (geom, pageNumber) => {
      const s = geom.safeRectPt;
      return [
        baseEl({
          element_type: 'heading',
          name: 'Tracing Heading',
          z_index: 0,
          x: s.x,
          y: s.y,
          width: s.width,
          height: 44,
          content: { text: 'Trace the Letters!' },
          style: { fontFamily: 'Fraunces', fontSize: 24, fontWeight: '600', color: '#1F1D1A', padding: 4 },
        }),
        baseEl({
          element_type: 'instruction',
          name: 'Tracing Prompt',
          z_index: 1,
          x: s.x,
          y: roundPt(s.y + 48),
          width: s.width,
          height: 36,
          content: { text: 'Start at the top, follow the dotted guides, then try writing on your own.' },
          style: { fontFamily: 'Plus Jakarta Sans', fontSize: 12, color: '#4A453D', padding: 4 },
        }),
        baseEl({
          element_type: 'tracing_letters',
          name: 'Dotted Tracing Row 1',
          z_index: 2,
          x: s.x,
          y: roundPt(s.y + 98),
          width: s.width,
          height: 110,
          content: { text: 'A  a  A  a  A  a', rows: 2, showGuideLines: true },
          style: { fontFamily: 'Plus Jakarta Sans', fontSize: 38, color: '#8A8478', lineColor: '#B5AFA2' },
        }),
        baseEl({
          element_type: 'tracing_letters',
          name: 'Dotted Tracing Row 2',
          z_index: 3,
          x: s.x,
          y: roundPt(s.y + 224),
          width: s.width,
          height: 110,
          content: { text: 'B  b  B  b  B  b', rows: 2, showGuideLines: true },
          style: { fontFamily: 'Plus Jakarta Sans', fontSize: 38, color: '#8A8478', lineColor: '#B5AFA2' },
        }),
        baseEl({
          element_type: 'writing_lines',
          name: 'Free Practice Lines',
          z_index: 4,
          x: s.x,
          y: roundPt(s.y + 356),
          width: s.width,
          height: roundPt(Math.max(120, s.height - 392)),
          content: { lines: 4, showMidline: true },
          style: { lineColor: '#7A746A' },
        }),
        footerPageNum(geom, pageNumber, 5),
      ];
    },
  },
  {
    key: 'coloring_page',
    name: 'Coloring Page',
    pageType: 'coloring',
    description: 'Clean printable border, short title, and large open line-art illustration slot.',
    buildElements: (geom, pageNumber) => {
      const s = geom.safeRectPt;
      return [
        baseEl({
          element_type: 'shape',
          name: 'Coloring Frame',
          z_index: 0,
          x: s.x,
          y: roundPt(s.y + 40),
          width: s.width,
          height: roundPt(s.height - 76),
          content: {},
          style: {
            shapeKind: 'rounded_rect',
            backgroundColor: '#FFFFFF',
            borderColor: '#1F1D1A',
            borderWidth: 2,
            borderStyle: 'solid',
            borderRadius: 12,
          },
        }),
        baseEl({
          element_type: 'heading',
          name: 'Coloring Title',
          z_index: 1,
          x: s.x,
          y: s.y,
          width: s.width,
          height: 34,
          content: { text: 'Color Me!' },
          style: { fontFamily: 'Fraunces', fontSize: 20, fontWeight: '600', textAlign: 'center', color: '#1F1D1A' },
        }),
        baseEl({
          element_type: 'image',
          name: 'Line Art Slot',
          z_index: 2,
          x: roundPt(s.x + 16),
          y: roundPt(s.y + 56),
          width: roundPt(s.width - 32),
          height: roundPt(s.height - 108),
          content: { title: 'Insert B&W coloring illustration', placement_mode: 'half_page' },
          style: {
            objectFit: 'contain',
            backgroundColor: '#FFFFFF',
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: '#D6D0C4',
          },
        }),
        footerPageNum(geom, pageNumber, 3),
      ];
    },
  },
  {
    key: 'vocabulary_page',
    name: 'Vocabulary Page',
    pageType: 'educational',
    description: 'Header and structured word-and-definition list ready for young readers.',
    buildElements: (geom, pageNumber) => {
      const s = geom.safeRectPt;
      return [
        baseEl({
          element_type: 'heading',
          name: 'Vocabulary Heading',
          z_index: 0,
          x: s.x,
          y: s.y,
          width: s.width,
          height: 44,
          content: { text: 'New Words to Know' },
          style: { fontFamily: 'Fraunces', fontSize: 22, fontWeight: '600', color: '#1F1D1A', padding: 4 },
        }),
        baseEl({
          element_type: 'vocabulary_list',
          name: 'Word Definitions',
          z_index: 1,
          x: s.x,
          y: roundPt(s.y + 58),
          width: s.width,
          height: roundPt(s.height - 96),
          content: {
            entries: [
              { word: 'Acorn', definition: 'The small nut that grows on an oak tree.' },
              { word: 'Meadow', definition: 'A sunny field covered in soft grass and flowers.' },
              { word: 'Curious', definition: 'Eager to explore, ask questions, and learn.' },
              { word: 'Gentle', definition: 'Kind, soft, and careful with others.' },
            ],
          },
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 13,
            color: '#1F1D1A',
            backgroundColor: '#FAF7F1',
            borderColor: '#E5DEC9',
            borderWidth: 1,
            borderStyle: 'solid',
            borderRadius: 8,
            padding: 14,
            lineHeight: 1.5,
          },
        }),
        footerPageNum(geom, pageNumber, 2),
      ];
    },
  },
  {
    key: 'question_and_answer',
    name: 'Question & Answer',
    pageType: 'quiz',
    description: 'Structured Q&A prompts paired with clear writing space for responses.',
    buildElements: (geom, pageNumber) => {
      const s = geom.safeRectPt;
      return [
        baseEl({
          element_type: 'heading',
          name: 'Q&A Heading',
          z_index: 0,
          x: s.x,
          y: s.y,
          width: s.width,
          height: 42,
          content: { text: 'Think & Answer' },
          style: { fontFamily: 'Fraunces', fontSize: 22, fontWeight: '600', color: '#1F1D1A', padding: 4 },
        }),
        baseEl({
          element_type: 'qa_block',
          name: 'Questions Block',
          z_index: 1,
          x: s.x,
          y: roundPt(s.y + 56),
          width: s.width,
          height: roundPt(s.height * 0.56),
          content: {
            qa_items: [
              { q: '1. What did the bear find under the oak tree?', a: '' },
              { q: '2. How many pinecones were on the path?', a: '' },
              { q: '3. Why is it helpful to share with friends?', a: '' },
            ],
          },
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 13,
            color: '#1F1D1A',
            lineHeight: 1.5,
            padding: 12,
            borderColor: '#DFD8C8',
            borderWidth: 1,
            borderStyle: 'solid',
            borderRadius: 8,
            backgroundColor: '#FFFFFF',
          },
        }),
        baseEl({
          element_type: 'answer_area',
          name: 'Bonus Reflection Box',
          z_index: 2,
          x: s.x,
          y: roundPt(s.y + 72 + s.height * 0.56),
          width: s.width,
          height: roundPt(Math.max(80, s.height * 0.24)),
          content: { label: 'Draw or write your own question here:' },
          style: {
            borderColor: '#8B8579',
            borderWidth: 1,
            borderStyle: 'dashed',
            borderRadius: 8,
            backgroundColor: '#FAF7F1',
            padding: 10,
          },
        }),
        footerPageNum(geom, pageNumber, 3),
      ];
    },
  },
  {
    key: 'matching_activity',
    name: 'Matching Activity',
    pageType: 'activity',
    description: 'Two-column draw-a-line matching puzzle with clear visual anchors.',
    buildElements: (geom, pageNumber) => {
      const s = geom.safeRectPt;
      return [
        baseEl({
          element_type: 'heading',
          name: 'Matching Title',
          z_index: 0,
          x: s.x,
          y: s.y,
          width: s.width,
          height: 42,
          content: { text: 'Match the Pairs!' },
          style: { fontFamily: 'Fraunces', fontSize: 22, fontWeight: '600', color: '#1F1D1A', padding: 4 },
        }),
        baseEl({
          element_type: 'instruction',
          name: 'Matching Directions',
          z_index: 1,
          x: s.x,
          y: roundPt(s.y + 46),
          width: s.width,
          height: 36,
          content: { text: 'Draw a line from each word on the left to its match on the right.' },
          style: { fontFamily: 'Plus Jakarta Sans', fontSize: 12, color: '#4A453D', padding: 4 },
        }),
        baseEl({
          element_type: 'matching_activity',
          name: 'Matching Pairs',
          z_index: 2,
          x: s.x,
          y: roundPt(s.y + 98),
          width: s.width,
          height: roundPt(s.height - 138),
          content: {
            left_items: ['Sun', 'Leaf', 'Cloud', 'Acorn'],
            right_items: ['Oak tree', 'Sky', 'Yellow', 'Green'],
          },
          style: {
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 14,
            color: '#1F1D1A',
            backgroundColor: '#FFFFFF',
            borderColor: '#DFD8C8',
            borderWidth: 1,
            borderStyle: 'solid',
            borderRadius: 8,
            padding: 16,
          },
        }),
        footerPageNum(geom, pageNumber, 3),
      ];
    },
  },
  {
    key: 'custom_layout',
    name: 'Custom Blank Canvas',
    pageType: 'custom',
    description: 'Clean blank page inside KDP safe margins with only a subtle footer page number.',
    buildElements: (geom, pageNumber) => [footerPageNum(geom, pageNumber, 0)],
  },
];

export function findBuiltinTemplate(key: BuiltinTemplateKey): BuiltinPageTemplate | undefined {
  return BUILTIN_PAGE_TEMPLATES.find((t) => t.key === key);
}
