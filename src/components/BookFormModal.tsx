import { useEffect, useState } from 'react';
import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { suggestProgressForStatus } from '../lib/formatters.ts';
import {
  AGE_GROUPS,
  BOOK_CATEGORIES,
  KDP_TRIM_SIZES,
  LANGUAGES,
  MARKETPLACES,
  PROJECT_STATUSES,
  type BleedConfig,
  type BookCategory,
  type BookDraftInput,
  type BookFormat,
  type InteriorType,
  type PaperType,
  type ProjectStatus,
} from '../types/studio.ts';

type StepNumber = 1 | 2 | 3;

export function BookFormModal() {
  const { isBookModalOpen, editingBook, closeBookModal, addBook, editBook, defaults } = useStudio();

  const [step, setStep] = useState<StepNumber>(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<BookCategory>('workbook');
  const [targetAgeGroup, setTargetAgeGroup] = useState('3-5 years');
  const [language, setLanguage] = useState('English');

  const [bookFormat, setBookFormat] = useState<BookFormat>('paperback');
  const [interiorType, setInteriorType] = useState<InteriorType>('black_and_white');
  const [trimSize, setTrimSize] = useState('8.5x11');
  const [targetPageCount, setTargetPageCount] = useState('80');
  const [paperType, setPaperType] = useState<PaperType>('white');
  const [bleedConfig, setBleedConfig] = useState<BleedConfig>('no_bleed');

  const [marketplace, setMarketplace] = useState('Amazon.com');
  const [authorName, setAuthorName] = useState('');
  const [publisherName, setPublisherName] = useState('MyBoo Publishing');
  const [keywordsInput, setKeywordsInput] = useState('');
  const [status, setStatus] = useState<ProjectStatus>('planning');
  const [progressPercent, setProgressPercent] = useState(15);

  useEffect(() => {
    if (!isBookModalOpen) return;
    setStep(1);
    setError(null);
    setSubmitting(false);

    if (editingBook) {
      setTitle(editingBook.title);
      setSubtitle(editingBook.subtitle);
      setDescription(editingBook.description);
      setCategory(editingBook.category);
      setTargetAgeGroup(editingBook.target_age_group);
      setLanguage(editingBook.language);
      setBookFormat(editingBook.book_format);
      setInteriorType(editingBook.interior_type);
      setTrimSize(editingBook.trim_size);
      setTargetPageCount(String(editingBook.target_page_count));
      setPaperType(editingBook.paper_type);
      setBleedConfig(editingBook.bleed_config);
      setMarketplace(editingBook.target_marketplace);
      setAuthorName(editingBook.author_name);
      setPublisherName(editingBook.publisher_name);
      setKeywordsInput(editingBook.keywords.join(', '));
      setStatus(editingBook.status);
      setProgressPercent(editingBook.progress_percent);
    } else {
      setTitle('');
      setSubtitle('');
      setDescription('');
      setCategory('workbook');
      setTargetAgeGroup('3-5 years');
      setLanguage(defaults.language || 'English');
      setBookFormat('paperback');
      setInteriorType('black_and_white');
      setTrimSize(defaults.trimSize || '8.5x11');
      setTargetPageCount('80');
      setPaperType('white');
      setBleedConfig('no_bleed');
      setMarketplace(defaults.marketplace || 'Amazon.com');
      setAuthorName(defaults.authorName || '');
      setPublisherName(defaults.publisherName || 'MyBoo Publishing');
      setKeywordsInput('');
      setStatus('planning');
      setProgressPercent(15);
    }
  }, [isBookModalOpen, editingBook, defaults]);

  useEffect(() => {
    if (!isBookModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeBookModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isBookModalOpen, closeBookModal]);

  if (!isBookModalOpen) return null;

  const validateStep1 = (): boolean => {
    if (!title.trim()) {
      setError('Please enter a book title before continuing.');
      return false;
    }
    setError(null);
    return true;
  };

  const validateStep2 = (): boolean => {
    const pages = Number(targetPageCount);
    if (!Number.isInteger(pages) || pages < 24 || pages > 828) {
      setError('Target page count must be a whole number between 24 and 828 pages.');
      return false;
    }
    setError(null);
    return true;
  };

  const handleNext = () => {
    if (step === 1 && !validateStep1()) return;
    if (step === 2 && !validateStep2()) return;
    setStep((s) => (s < 3 ? ((s + 1) as StepNumber) : s));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateStep1() || !validateStep2()) return;

    const keywords = keywordsInput
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean)
      .slice(0, 20);

    const normalizedPaper: PaperType =
      bookFormat !== 'ebook' && interiorType !== 'black_and_white' ? 'white' : paperType;

    const draft: BookDraftInput = {
      title: title.trim(),
      subtitle: subtitle.trim(),
      description: description.trim(),
      target_age_group: targetAgeGroup,
      language,
      category,
      book_format: bookFormat,
      interior_type: interiorType,
      trim_size: trimSize,
      target_page_count: Number(targetPageCount),
      paper_type: normalizedPaper,
      ink_type: interiorType === 'black_and_white' ? 'black' : 'color',
      bleed_config: bleedConfig,
      target_marketplace: marketplace,
      keywords,
      author_name: authorName.trim(),
      publisher_name: publisherName.trim() || 'MyBoo Publishing',
      isbn: editingBook?.isbn ?? null,
      status,
      previous_status: editingBook?.previous_status ?? null,
      progress_percent: Math.max(0, Math.min(100, Number(progressPercent) || 0)),
      is_archived: status === 'archived',
      is_sample: editingBook?.is_sample ?? false,
    };

    setSubmitting(true);
    const saved = editingBook ? await editBook(editingBook.id, draft) : await addBook(draft);
    setSubmitting(false);

    if (saved) {
      closeBookModal();
    }
  };

  const steps: { id: StepNumber; label: string }[] = [
    { id: 1, label: '01. Concept' },
    { id: 2, label: '02. Print Specs' },
    { id: 3, label: '03. Publishing' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="book-modal-title"
    >
      <div className="w-full max-w-2xl bg-paper border border-border-strong rounded-md shadow-sm flex flex-col max-h-[90vh]">
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-border-hairline">
          <div>
            <h2 id="book-modal-title" className="font-display text-2xl font-semibold text-ink">
              {editingBook ? 'Edit Book Project' : 'Create New Book'}
            </h2>
            <p className="text-sm text-ink-muted mt-1">
              Configure editorial identity and KDP print specifications.
            </p>
          </div>
          <button
            type="button"
            onClick={closeBookModal}
            aria-label="Close modal"
            className="p-2 text-ink-muted hover:text-ink hover:bg-cream rounded transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-6 px-6 py-3 border-b border-border-hairline bg-ivory">
          {steps.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                if (s.id > 1 && !validateStep1()) return;
                if (s.id > 2 && !validateStep2()) return;
                setStep(s.id);
              }}
              className={`text-xs font-medium pb-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                step === s.id
                  ? 'border-amber-accent text-ink'
                  : 'border-transparent text-ink-muted hover:text-ink-secondary'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-6 overflow-y-auto space-y-5 flex-1">
            {error && (
              <div
                className="px-4 py-3 text-sm text-status-err bg-status-err-bg border border-status-err/20 rounded"
                role="alert"
              >
                {error}
              </div>
            )}

            {step === 1 && (
              <div className="space-y-4">
                <div>
                  <label htmlFor="book-title" className="block text-sm font-medium text-ink mb-1.5">
                    Title <span className="text-status-err">*</span>
                  </label>
                  <input
                    id="book-title"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="My First Pencil & Writing Skills Workbook"
                    className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink placeholder:text-ink-muted/70"
                  />
                </div>

                <div>
                  <label htmlFor="book-subtitle" className="block text-sm font-medium text-ink mb-1.5">
                    Subtitle
                  </label>
                  <input
                    id="book-subtitle"
                    type="text"
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    placeholder="Pre-Writing Lines, Curves, Shapes & Tracing Practice"
                    className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink placeholder:text-ink-muted/70"
                  />
                </div>

                <div>
                  <label htmlFor="book-desc" className="block text-sm font-medium text-ink mb-1.5">
                    Description
                  </label>
                  <textarea
                    id="book-desc"
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Brief editorial summary of learning goals and intended reader experience..."
                    className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink placeholder:text-ink-muted/70 resize-y"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="book-category" className="block text-sm font-medium text-ink mb-1.5">
                      Category
                    </label>
                    <select
                      id="book-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value as BookCategory)}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      {BOOK_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="book-age" className="block text-sm font-medium text-ink mb-1.5">
                      Target age group
                    </label>
                    <select
                      id="book-age"
                      value={targetAgeGroup}
                      onChange={(e) => setTargetAgeGroup(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      {AGE_GROUPS.map((age) => (
                        <option key={age} value={age}>
                          {age}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="book-lang" className="block text-sm font-medium text-ink mb-1.5">
                      Language
                    </label>
                    <select
                      id="book-lang"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      {LANGUAGES.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="book-format" className="block text-sm font-medium text-ink mb-1.5">
                      Format
                    </label>
                    <select
                      id="book-format"
                      value={bookFormat}
                      onChange={(e) => setBookFormat(e.target.value as BookFormat)}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      <option value="paperback">Paperback</option>
                      <option value="hardcover">Hardcover</option>
                      <option value="ebook">eBook</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="book-interior" className="block text-sm font-medium text-ink mb-1.5">
                      Interior &amp; ink
                    </label>
                    <select
                      id="book-interior"
                      value={interiorType}
                      onChange={(e) => setInteriorType(e.target.value as InteriorType)}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      <option value="black_and_white">Black &amp; White (Black Ink)</option>
                      <option value="standard_color">Standard Color</option>
                      <option value="premium_color">Premium Color</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="book-trim" className="block text-sm font-medium text-ink mb-1.5">
                      Trim size
                    </label>
                    <select
                      id="book-trim"
                      value={trimSize}
                      onChange={(e) => setTrimSize(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      {KDP_TRIM_SIZES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="book-pages" className="block text-sm font-medium text-ink mb-1.5">
                      Target page count
                    </label>
                    <input
                      id="book-pages"
                      type="number"
                      min={24}
                      max={828}
                      value={targetPageCount}
                      onChange={(e) => setTargetPageCount(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-paper border border-border-strong rounded text-ink"
                    />
                    <p className="text-xs text-ink-muted mt-1">Standard range: 24–828 pages.</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="book-paper" className="block text-sm font-medium text-ink mb-1.5">
                      Paper stock
                    </label>
                    <select
                      id="book-paper"
                      value={paperType}
                      onChange={(e) => setPaperType(e.target.value as PaperType)}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      <option value="white">White paper</option>
                      <option value="cream">Cream paper</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="book-bleed" className="block text-sm font-medium text-ink mb-1.5">
                      Bleed setting
                    </label>
                    <select
                      id="book-bleed"
                      value={bleedConfig}
                      onChange={(e) => setBleedConfig(e.target.value as BleedConfig)}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      <option value="no_bleed">No bleed</option>
                      <option value="bleed">Bleed (PDF edge-to-edge)</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="book-author" className="block text-sm font-medium text-ink mb-1.5">
                      Author name
                    </label>
                    <input
                      id="book-author"
                      type="text"
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                      placeholder="e.g. Nadia Benali"
                      className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink placeholder:text-ink-muted/70"
                    />
                  </div>

                  <div>
                    <label htmlFor="book-publisher" className="block text-sm font-medium text-ink mb-1.5">
                      Publisher / imprint
                    </label>
                    <input
                      id="book-publisher"
                      type="text"
                      value={publisherName}
                      onChange={(e) => setPublisherName(e.target.value)}
                      placeholder="MyBoo Publishing"
                      className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink placeholder:text-ink-muted/70"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="book-marketplace" className="block text-sm font-medium text-ink mb-1.5">
                      Target marketplace
                    </label>
                    <select
                      id="book-marketplace"
                      value={marketplace}
                      onChange={(e) => setMarketplace(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      {MARKETPLACES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="book-status" className="block text-sm font-medium text-ink mb-1.5">
                      Project status
                    </label>
                    <select
                      id="book-status"
                      value={status}
                      onChange={(e) => {
                        const next = e.target.value as ProjectStatus;
                        setStatus(next);
                        if (!editingBook) {
                          setProgressPercent(suggestProgressForStatus(next));
                        }
                      }}
                      className="w-full px-3 py-2 text-sm bg-paper border border-border-strong rounded text-ink"
                    >
                      {PROJECT_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="book-keywords" className="block text-sm font-medium text-ink mb-1.5">
                    Keywords (comma-separated)
                  </label>
                  <input
                    id="book-keywords"
                    type="text"
                    value={keywordsInput}
                    onChange={(e) => setKeywordsInput(e.target.value)}
                    placeholder="preschool workbook, pencil control, tracing lines, ages 3-5"
                    className="w-full px-3.5 py-2 text-sm bg-paper border border-border-strong rounded text-ink placeholder:text-ink-muted/70"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="book-progress" className="text-sm font-medium text-ink">
                      Workflow progress
                    </label>
                    <span className="font-mono text-xs tabular-nums text-ink-secondary">
                      {progressPercent}%
                    </span>
                  </div>
                  <input
                    id="book-progress"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={progressPercent}
                    onChange={(e) => setProgressPercent(Number(e.target.value))}
                    className="w-full accent-amber-accent"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-4 px-6 py-4 border-t border-border-hairline bg-ivory">
            <div>
              {step > 1 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => (s - 1) as StepNumber)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={closeBookModal}
                  className="px-3 py-2 text-sm font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              {step < 3 ? (
                <button
                  type="button"
                  onClick={handleNext}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-medium bg-ink text-paper rounded hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
                >
                  <span>Continue</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 text-sm font-medium bg-amber-accent text-paper rounded hover:bg-amber-accent-hover transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  {submitting
                    ? 'Saving...'
                    : editingBook
                      ? 'Save Changes'
                      : 'Create Book'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
