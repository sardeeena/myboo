import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateKdpSpecs,
  getGutterMarginIn,
  KDP_RULESET_METADATA,
  KDP_SPINE_MULTIPLIER_IN,
} from '../shared/kdpSpecs.ts';

describe('KDP Specification Calculator (Versioned Ruleset)', () => {
  it('records ruleset version, verification date, source URLs, and separated errors/warnings', () => {
    const res = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.5x11',
      target_page_count: 100,
      bleed_config: 'no_bleed',
    });
    assert.equal(res.rulesetVersion, KDP_RULESET_METADATA.version);
    assert.equal(res.verifiedDate, KDP_RULESET_METADATA.verifiedDate);
    assert.deepEqual(res.sourceUrls, [...KDP_RULESET_METADATA.sourceUrls]);
    assert.ok(Array.isArray(res.errors));
    assert.ok(Array.isArray(res.warnings));
    assert.equal(res.selectedSpecs.trim_size, '8.5x11');
  });

  it('calculates exact spine width for white, cream, and premium color paperbacks', () => {
    const white = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.5x11',
      target_page_count: 100,
      bleed_config: 'no_bleed',
    });
    assert.equal(
      white.spineWidthIn,
      Math.round(100 * KDP_SPINE_MULTIPLIER_IN.black_and_white_white * 1000) / 1000,
    );
    assert.equal(white.isEligible, true);

    const cream = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'black_and_white',
      paper_type: 'cream',
      ink_type: 'black',
      trim_size: '6x9',
      target_page_count: 200,
      bleed_config: 'no_bleed',
    });
    assert.equal(cream.spineWidthIn, 0.5);

    const premColor = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'premium_color',
      paper_type: 'white',
      ink_type: 'color',
      trim_size: '8.5x8.5',
      target_page_count: 40,
      bleed_config: 'bleed',
    });
    assert.equal(premColor.spineWidthIn, 0.094);
    assert.equal(premColor.interiorPdfWidthIn, 8.625);
    assert.equal(premColor.interiorPdfHeightIn, 8.75);
    assert.equal(premColor.outsideMarginIn, 0.375);
  });

  it('enforces official per-trim page limits (not one generic large-trim cap)', () => {
    // 7x10, 8x10, 6.14x9.21, 7.5x9.25 allow up to 828 white / 776 cream
    for (const trim of ['6.14x9.21', '7x10', '7.5x9.25', '8x10']) {
      const white = evaluateKdpSpecs({
        book_format: 'paperback',
        interior_type: 'black_and_white',
        paper_type: 'white',
        ink_type: 'black',
        trim_size: trim,
        target_page_count: 828,
        bleed_config: 'no_bleed',
      });
      assert.equal(white.isEligible, true, `${trim} white 828pp should be eligible`);
      assert.equal(white.pageBounds?.max, 828);

      const cream = evaluateKdpSpecs({
        book_format: 'paperback',
        interior_type: 'black_and_white',
        paper_type: 'cream',
        ink_type: 'black',
        trim_size: trim,
        target_page_count: 776,
        bleed_config: 'no_bleed',
      });
      assert.equal(cream.isEligible, true, `${trim} cream 776pp should be eligible`);
      assert.equal(cream.pageBounds?.max, 776);
    }

    // 8.5x8.5 and 8.5x11 cap at 590 white / 550 cream
    for (const trim of ['8.5x8.5', '8.5x11']) {
      const whiteOk = evaluateKdpSpecs({
        book_format: 'paperback',
        interior_type: 'black_and_white',
        paper_type: 'white',
        ink_type: 'black',
        trim_size: trim,
        target_page_count: 590,
        bleed_config: 'no_bleed',
      });
      assert.equal(whiteOk.isEligible, true);

      const whiteOver = evaluateKdpSpecs({
        book_format: 'paperback',
        interior_type: 'black_and_white',
        paper_type: 'white',
        ink_type: 'black',
        trim_size: trim,
        target_page_count: 591,
        bleed_config: 'no_bleed',
      });
      assert.equal(whiteOver.isEligible, false);

      const creamOver = evaluateKdpSpecs({
        book_format: 'paperback',
        interior_type: 'black_and_white',
        paper_type: 'cream',
        ink_type: 'black',
        trim_size: trim,
        target_page_count: 551,
        bleed_config: 'no_bleed',
      });
      assert.equal(creamOver.isEligible, false);
    }
  });

  it('rejects hardcover standard color and paperback-only / hardcover-only trim mismatches', () => {
    const hcStdColor = evaluateKdpSpecs({
      book_format: 'hardcover',
      interior_type: 'standard_color',
      paper_type: 'white',
      ink_type: 'color',
      trim_size: '6x9',
      target_page_count: 100,
      bleed_config: 'no_bleed',
    });
    assert.equal(hcStdColor.isEligible, false);
    assert.ok(hcStdColor.errors.some((e) => e.kind === 'unsupported_combination'));

    const pb825x11 = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.25x11',
      target_page_count: 100,
      bleed_config: 'no_bleed',
    });
    assert.equal(pb825x11.isEligible, false);

    const hc825x11 = evaluateKdpSpecs({
      book_format: 'hardcover',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.25x11',
      target_page_count: 100,
      bleed_config: 'no_bleed',
    });
    assert.equal(hc825x11.isEligible, true);
    assert.equal(hc825x11.spineTextAllowed, true);
    assert.equal(hc825x11.spineWidthIn, Math.round((100 * 0.002252 + 0.189) * 1000) / 1000);
  });

  it('distinguishes missing selections from unsupported combinations', () => {
    const missing = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '',
      target_page_count: 0,
      bleed_config: 'no_bleed',
    });
    assert.equal(missing.isEligible, false);
    assert.ok(missing.errors.some((e) => e.kind === 'missing_selection'));
  });

  it('enforces official KDP gutter margin brackets across 24–828 pages', () => {
    assert.equal(getGutterMarginIn(24), 0.375);
    assert.equal(getGutterMarginIn(150), 0.375);
    assert.equal(getGutterMarginIn(151), 0.5);
    assert.equal(getGutterMarginIn(300), 0.5);
    assert.equal(getGutterMarginIn(301), 0.625);
    assert.equal(getGutterMarginIn(500), 0.625);
    assert.equal(getGutterMarginIn(501), 0.75);
    assert.equal(getGutterMarginIn(700), 0.75);
    assert.equal(getGutterMarginIn(701), 0.875);
    assert.equal(getGutterMarginIn(828), 0.875);
  });

  it('rejects incompatible paper & ink combinations', () => {
    const res = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'standard_color',
      paper_type: 'cream',
      ink_type: 'color',
      trim_size: '6x9',
      target_page_count: 100,
      bleed_config: 'no_bleed',
    });
    assert.equal(res.isEligible, false);
    assert.ok(res.checks.some((c) => c.id === 'paper_ink_compat' && c.severity === 'error'));
  });

  it('flags spine text ineligible below 79 pages (paperback) and 80 pages (hardcover)', () => {
    const pb = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.5x11',
      target_page_count: 60,
      bleed_config: 'no_bleed',
    });
    assert.equal(pb.spineTextAllowed, false);

    const hc = evaluateKdpSpecs({
      book_format: 'hardcover',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '7x10',
      target_page_count: 78,
      bleed_config: 'no_bleed',
    });
    assert.equal(hc.spineTextAllowed, false);
  });

  it('computes paperback full wraparound cover width and height', () => {
    const res = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.5x11',
      target_page_count: 90,
      bleed_config: 'no_bleed',
    });
    assert.equal(res.coverFullWidthIn, 17.453);
    assert.equal(res.coverFullHeightIn, 11.25);
  });
});
