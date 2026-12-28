import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateKdpSpecs,
  getGutterMarginIn,
  KDP_SPINE_MULTIPLIER_IN,
} from '../shared/kdpSpecs.ts';

describe('KDP Specification Calculator', () => {
  it('calculates exact spine width for white, cream, standard color, and premium color paperbacks', () => {
    const white = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.5x11',
      target_page_count: 100,
      bleed_config: 'no_bleed',
    });
    assert.equal(white.spineWidthIn, Math.round(100 * KDP_SPINE_MULTIPLIER_IN.black_and_white_white * 1000) / 1000);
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

  it('enforces page count limits for standard color, large trim, and hardcover', () => {
    const stdTooShort = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'standard_color',
      paper_type: 'white',
      ink_type: 'color',
      trim_size: '6x9',
      target_page_count: 50,
      bleed_config: 'no_bleed',
    });
    assert.equal(stdTooShort.isEligible, false);

    const largeOverLimit = evaluateKdpSpecs({
      book_format: 'paperback',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.5x11',
      target_page_count: 600,
      bleed_config: 'no_bleed',
    });
    assert.equal(largeOverLimit.isEligible, false);
    assert.equal(largeOverLimit.pageBounds?.max, 590);

    const hardcoverBadTrim = evaluateKdpSpecs({
      book_format: 'hardcover',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.5x11',
      target_page_count: 100,
      bleed_config: 'no_bleed',
    });
    assert.equal(hardcoverBadTrim.isEligible, false);

    const hardcoverValid = evaluateKdpSpecs({
      book_format: 'hardcover',
      interior_type: 'black_and_white',
      paper_type: 'white',
      ink_type: 'black',
      trim_size: '8.25x11',
      target_page_count: 100,
      bleed_config: 'no_bleed',
    });
    assert.equal(hardcoverValid.isEligible, true);
    assert.equal(hardcoverValid.spineTextAllowed, true);
    assert.equal(hardcoverValid.spineWidthIn, Math.round((100 * 0.002252 + 0.189) * 1000) / 1000);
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
    // 0.125 + 8.5 + (90 * 0.002252 = 0.203) + 8.5 + 0.125 = 17.453
    assert.equal(res.coverFullWidthIn, 17.453);
    assert.equal(res.coverFullHeightIn, 11.25);
  });
});
