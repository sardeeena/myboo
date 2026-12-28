import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Columns2,
  FolderPlus,
  History,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Palette,
  PenTool,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ILLUSTRATION_STYLE_PRESETS,
  composeIllustrationPrompt,
  type AllowedImageMimeType,
  type IllustrationAspectRatio,
  type IllustrationAssetKind,
  type IllustrationComplexity,
  type IllustrationGenerateAction,
  type IllustrationPlacementMode,
  type IllustrationPromptSpec,
  type IllustrationSize,
  type IllustrationStyleInput,
} from '../../shared/illustrationSchemas.ts';
import { useStudio } from '../context/StudioContext.tsx';
import { formatRelativeDate } from '../lib/formatters.ts';
import {
  approveCharacterVisualRef,
  createCharacterVisualRef,
  createIllustrationCollection,
  createIllustrationStyle,
  deleteIllustrationAsset,
  generateIllustrationAsset,
  loadIllustrationOverview,
  loadIllustrationUsage,
  updateIllustrationStatus,
  updateIllustrationStyle,
  uploadIllustrationAsset,
} from '../lib/illustrationRepository.ts';
import type { PlannedPage } from '../types/phase3.ts';
import type { AiGenerationLogEntry, ContinuityCharacter } from '../types/phase4.ts';
import {
  APPROVAL_STATUS_LABELS,
  ASSET_KIND_LABELS,
  ILLUSTRATION_ACTIONS,
  PLACEMENT_MODE_LABELS,
  PROVENANCE_BADGE_LABELS,
  type AcceptedDraftPreview,
  type CharacterVisualRefRecord,
  type IllustrationApprovalStatus,
  type IllustrationCollectionRecord,
  type IllustrationRecord,
  type IllustrationStyleRecord,
  type ImageProviderInfo,
  type ImageUsageSummary,
} from '../types/phase5.ts';

type LabTab = 'gallery' | 'studio' | 'styles' | 'characters' | 'usage';
type GridDensity = 'compact' | 'standard' | 'large';

const EMPTY_PROMPT_SPEC: IllustrationPromptSpec = {
  subject: '',
  scene: '',
  action: '',
  composition: 'clear focal point with generous breathing room for layout text',
  camera_angle: 'eye-level friendly perspective',
  environment: '',
  palette: '',
  lighting: 'soft warm natural daylight',
  background: 'clean uncluttered background',
  placement_notes: '',
  extra_instructions: '',
};

const EMPTY_STYLE_FORM: IllustrationStyleInput = {
  name: '',
  preset_key: 'custom',
  color_palette: '',
  line_weight: 'medium clean outlines',
  texture: '',
  shading: 'soft gentle shading',
  background_treatment: 'clean uncluttered backdrop',
  complexity: 'balanced',
  intended_age_group: '4-7 years',
  consistency_instructions: '',
  is_default: false,
};

function getAssetPreviewSrc(item: IllustrationRecord): string | null {
  return item.signed_url || item.local_preview_url || null;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function statusBadgeClass(status: IllustrationApprovalStatus): string {
  if (status === 'approved') return 'bg-status-ok-bg text-status-ok border-status-ok/30';
  if (status === 'rejected') return 'bg-status-err-bg text-status-err border-status-err/30';
  if (status === 'in_review') return 'bg-status-warn-bg text-status-warn border-amber-rule';
  return 'bg-ivory-deep text-ink-muted border-border';
}

function toCharacterKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'character';
}

export function IllustrationLabView() {
  const { activeBook, accessToken, setActiveNav, showNotice } = useStudio();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<LabTab>('gallery');
  const [loading, setLoading] = useState(false);

  const [pages, setPages] = useState<PlannedPage[]>([]);
  const [acceptedDrafts, setAcceptedDrafts] = useState<AcceptedDraftPreview[]>([]);
  const [continuityChars, setContinuityChars] = useState<ContinuityCharacter[]>([]);
  const [collections, setCollections] = useState<IllustrationCollectionRecord[]>([]);
  const [styles, setStyles] = useState<IllustrationStyleRecord[]>([]);
  const [characterRefs, setCharacterRefs] = useState<CharacterVisualRefRecord[]>([]);
  const [illustrations, setIllustrations] = useState<IllustrationRecord[]>([]);
  const [provider, setProvider] = useState<ImageProviderInfo | null>(null);
  const [usage, setUsage] = useState<ImageUsageSummary | null>(null);
  const [usageHistory, setUsageHistory] = useState<AiGenerationLogEntry[]>([]);

  // Gallery state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterPageId, setFilterPageId] = useState('');
  const [filterCharKey, setFilterCharKey] = useState('');
  const [filterKind, setFilterKind] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterCollectionId, setFilterCollectionId] = useState('');
  const [gridDensity, setGridDensity] = useState<GridDensity>('standard');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showComparePanel, setShowComparePanel] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [newCollectionDesc, setNewCollectionDesc] = useState('');
  const [creatingCollection, setCreatingCollection] = useState(false);

  // Studio composer state
  const [studioTitle, setStudioTitle] = useState('');
  const [studioAction, setStudioAction] = useState<IllustrationGenerateAction>('generate');
  const [studioAssetKind, setStudioAssetKind] = useState<IllustrationAssetKind>('page_illustration');
  const [studioPlacementMode, setStudioPlacementMode] = useState<IllustrationPlacementMode>('half_page');
  const [studioPageId, setStudioPageId] = useState('');
  const [studioCollectionId, setStudioCollectionId] = useState('');
  const [studioStyleId, setStudioStyleId] = useState('');
  const [studioCharRefId, setStudioCharRefId] = useState('');
  const [studioParentId, setStudioParentId] = useState<string | null>(null);
  const [studioAspectRatio, setStudioAspectRatio] = useState<IllustrationAspectRatio>('1:1');
  const [studioSize, setStudioSize] = useState<IllustrationSize>('1K');
  const [promptSpec, setPromptSpec] = useState<IllustrationPromptSpec>(EMPTY_PROMPT_SPEC);
  const [customPromptOverride, setCustomPromptOverride] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [generating, setGenerating] = useState(false);

  // Manual upload state
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadMime, setUploadMime] = useState<AllowedImageMimeType>('image/png');
  const [uploadBase64, setUploadBase64] = useState<string | null>(null);
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Asset action state
  const [updatingAssetId, setUpdatingAssetId] = useState<string | null>(null);
  const [attachPageId, setAttachPageId] = useState('');
  const [attachPlacement, setAttachPlacement] = useState<IllustrationPlacementMode>('half_page');

  // Style form state
  const [editingStyleId, setEditingStyleId] = useState<string | null>(null);
  const [styleForm, setStyleForm] = useState<IllustrationStyleInput>(EMPTY_STYLE_FORM);
  const [savingStyle, setSavingStyle] = useState(false);

  // Character ref form state
  const [charFormKey, setCharFormKey] = useState('');
  const [charFormName, setCharFormName] = useState('');
  const [charFormDesc, setCharFormDesc] = useState('');
  const [charFormAppearance, setCharFormAppearance] = useState('');
  const [charFormClothing, setCharFormClothing] = useState('');
  const [charFormColors, setCharFormColors] = useState('');
  const [charFormAccessories, setCharFormAccessories] = useState('');
  const [charFormPersonality, setCharFormPersonality] = useState('');
  const [charFormVisualPrompt, setCharFormVisualPrompt] = useState('');
  const [charFormRefIllId, setCharFormRefIllId] = useState('');
  const [savingCharRef, setSavingCharRef] = useState(false);

  const refreshOverview = useCallback(async () => {
    if (!activeBook) return;
    setLoading(true);
    try {
      const data = await loadIllustrationOverview(accessToken, activeBook);
      const nextPages = data.plan?.pages ?? [];
      setPages(nextPages);
      setAcceptedDrafts(data.acceptedDrafts ?? []);
      setContinuityChars(data.continuity?.characters ?? []);
      setCollections(data.collections ?? []);
      setStyles(data.styles ?? []);
      setCharacterRefs(data.characterReferences ?? []);
      setIllustrations(data.illustrations ?? []);
      setProvider(data.provider);
      setUsage(data.usage);

      const defaultStyle = (data.styles ?? []).find((s) => s.is_default);
      setStudioStyleId((prev) => prev || defaultStyle?.id || '');
      setSelectedId((prev) => {
        if (prev && (data.illustrations ?? []).some((i) => i.id === prev)) return prev;
        return data.illustrations?.[0]?.id ?? null;
      });
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to load Illustration Lab.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, activeBook, showNotice]);

  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  useEffect(() => {
    if (tab !== 'usage' || !activeBook) return;
    let active = true;
    loadIllustrationUsage(accessToken, activeBook.id)
      .then((res) => {
        if (!active) return;
        setUsage(res.usage);
        setProvider(res.provider);
        setUsageHistory(res.history ?? []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [tab, accessToken, activeBook]);

  const selectedIllustration = useMemo(
    () => illustrations.find((i) => i.id === selectedId) ?? null,
    [illustrations, selectedId],
  );

  useEffect(() => {
    if (!selectedIllustration) return;
    setAttachPageId(selectedIllustration.plan_page_id ?? '');
    setAttachPlacement(selectedIllustration.placement_mode);
  }, [selectedIllustration]);

  const selectedPage = useMemo(
    () => pages.find((p) => p.id === studioPageId) ?? null,
    [pages, studioPageId],
  );

  const acceptedDraftForSelectedPage = useMemo(
    () => acceptedDrafts.find((d) => d.plan_page_id === studioPageId) ?? null,
    [acceptedDrafts, studioPageId],
  );

  const selectedStyle = useMemo(
    () => styles.find((s) => s.id === studioStyleId) ?? null,
    [styles, studioStyleId],
  );

  const selectedCharRef = useMemo(
    () => characterRefs.find((r) => r.id === studioCharRefId) ?? null,
    [characterRefs, studioCharRefId],
  );

  const liveComposedPrompt = useMemo(
    () =>
      composeIllustrationPrompt({
        action: studioAction,
        spec: {
          ...promptSpec,
          subject: promptSpec.subject || studioTitle || 'Main illustration subject',
        },
        style: selectedStyle,
        characterRef: selectedCharRef,
        interiorType: activeBook?.interior_type,
        targetAgeGroup: activeBook?.target_age_group,
        negativePrompt,
        customPromptOverride,
      }),
    [
      studioAction,
      promptSpec,
      studioTitle,
      selectedStyle,
      selectedCharRef,
      activeBook?.interior_type,
      activeBook?.target_age_group,
      negativePrompt,
      customPromptOverride,
    ],
  );

  const filteredIllustrations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return illustrations.filter((item) => {
      if (filterPageId && item.plan_page_id !== filterPageId) return false;
      if (filterCharKey && item.character_key !== filterCharKey) return false;
      if (filterKind && item.asset_kind !== filterKind) return false;
      if (filterStatus && item.approval_status !== filterStatus) return false;
      if (filterCollectionId && item.collection_id !== filterCollectionId) return false;
      if (q) {
        const hay = [item.title, item.prompt, item.character_key ?? '', ...(item.tags ?? [])]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    illustrations,
    searchQuery,
    filterPageId,
    filterCharKey,
    filterKind,
    filterStatus,
    filterCollectionId,
  ]);

  const versionHistoryForSelected = useMemo(() => {
    if (!selectedIllustration) return [];
    const grp = selectedIllustration.version_group_id;
    if (!grp) return [selectedIllustration];
    return illustrations
      .filter((i) => i.version_group_id === grp)
      .sort((a, b) => b.version_number - a.version_number);
  }, [illustrations, selectedIllustration]);

  const uniqueCharacterKeys = useMemo(() => {
    const set = new Set<string>();
    characterRefs.forEach((r) => set.add(r.character_key));
    illustrations.forEach((i) => {
      if (i.character_key) set.add(i.character_key);
    });
    return Array.from(set).sort();
  }, [characterRefs, illustrations]);

  const groupedCharacterRefs = useMemo(() => {
    const map = new Map<string, CharacterVisualRefRecord[]>();
    characterRefs.forEach((r) => {
      const list = map.get(r.character_key) ?? [];
      list.push(r);
      map.set(r.character_key, list);
    });
    map.forEach((list) => list.sort((a, b) => b.version_number - a.version_number));
    return Array.from(map.entries());
  }, [characterRefs]);

  const compareItems = useMemo(
    () => compareIds.map((id) => illustrations.find((i) => i.id === id)).filter(Boolean) as IllustrationRecord[],
    [compareIds, illustrations],
  );

  const toggleCompare = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const applyPageContextToStudio = (pageId: string) => {
    setStudioPageId(pageId);
    const page = pages.find((p) => p.id === pageId);
    const draft = acceptedDrafts.find((d) => d.plan_page_id === pageId);
    if (!page) return;
    if (!studioTitle) setStudioTitle(`Page ${page.page_number}: ${page.title}`);
    const cue = draft?.structured_content?.illustration_cue || '';
    setPromptSpec((prev) => ({
      ...prev,
      subject: prev.subject || page.title,
      scene: cue || page.illustration_requirements || page.content_brief || prev.scene,
    }));
  };

  const startVariationFromAsset = (asset: IllustrationRecord, action: IllustrationGenerateAction) => {
    setStudioParentId(asset.id);
    setStudioAction(action);
    setStudioTitle(`${asset.title} (${action.replace(/_/g, ' ')})`);
    setStudioAssetKind(asset.asset_kind);
    setStudioPlacementMode(asset.placement_mode);
    setStudioPageId(asset.plan_page_id ?? '');
    setStudioCollectionId(asset.collection_id ?? '');
    setStudioStyleId(asset.style_id ?? '');
    setStudioCharRefId(asset.character_ref_id ?? '');
    if (asset.prompt_spec && typeof asset.prompt_spec === 'object') {
      setPromptSpec({ ...EMPTY_PROMPT_SPEC, ...asset.prompt_spec, subject: asset.prompt_spec.subject || asset.title });
    } else {
      setPromptSpec({ ...EMPTY_PROMPT_SPEC, subject: asset.title });
    }
    setNegativePrompt(asset.negative_prompt ?? '');
    setTagsInput((asset.tags ?? []).join(', '));
    setTab('studio');
  };

  const handleFileChange = (file: File | null) => {
    if (!file) return;
    if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as AllowedImageMimeType)) {
      showNotice('error', 'Only PNG, JPEG, and WebP images are supported.');
      return;
    }
    const maxBytes = 15 * 1024 * 1024;
    if (file.size > maxBytes) {
      showNotice('error', 'Image exceeds the 15 MB upload limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setUploadFileName(file.name);
      setUploadMime(file.type as AllowedImageMimeType);
      setUploadBase64(base64);
      setUploadPreviewUrl(result);
      if (!studioTitle) {
        setStudioTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 120));
      }
    };
    reader.onerror = () => {
      showNotice('error', 'Could not read the selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleUploadSubmit = async () => {
    if (!activeBook || !uploadBase64) return;
    const title = studioTitle.trim() || uploadFileName || 'Uploaded Illustration';
    setUploading(true);
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 15);
      const created = await uploadIllustrationAsset(accessToken, activeBook, {
        title,
        asset_kind: studioAssetKind,
        placement_mode: studioPlacementMode,
        plan_page_id: studioPageId || null,
        collection_id: studioCollectionId || null,
        style_id: studioStyleId || null,
        character_ref_id: studioCharRefId || null,
        character_key: selectedCharRef?.character_key ?? null,
        parent_illustration_id: studioParentId,
        mime_type: uploadMime,
        base64_data: uploadBase64,
        prompt: customPromptOverride.trim() || promptSpec.subject.trim(),
        negative_prompt: negativePrompt.trim(),
        tags,
      });
      setIllustrations((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setUploadBase64(null);
      setUploadPreviewUrl(null);
      setUploadFileName('');
      setStudioParentId(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      showNotice('success', `Uploaded "${created.title}" (v${created.version_number}) with technical QC check.`);
      setTab('gallery');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleGenerateSubmit = async () => {
    if (!activeBook) return;
    if (!studioTitle.trim() || !promptSpec.subject.trim()) {
      showNotice('warning', 'Enter both a title and a subject before generating.');
      return;
    }
    setGenerating(true);
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 15);
      const created = await generateIllustrationAsset(accessToken, activeBook.id, {
        title: studioTitle.trim(),
        action: studioAction,
        asset_kind: studioAssetKind,
        placement_mode: studioPlacementMode,
        plan_page_id: studioPageId || null,
        collection_id: studioCollectionId || null,
        style_id: studioStyleId || null,
        character_ref_id: studioCharRefId || null,
        character_key: selectedCharRef?.character_key ?? null,
        parent_illustration_id: studioParentId,
        aspect_ratio: studioAspectRatio,
        image_size: studioSize,
        prompt_spec: promptSpec,
        custom_prompt_override: customPromptOverride.trim(),
        negative_prompt: negativePrompt.trim(),
        tags,
        is_black_and_white_book: activeBook.interior_type === 'black_and_white',
      });
      setIllustrations((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setStudioParentId(null);
      showNotice('success', `Generated "${created.title}" (v${created.version_number}). Review before approving.`);
      setTab('gallery');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleAssetStatusAction = async (
    item: IllustrationRecord,
    action: 'approve' | 'reject' | 'in_review' | 'attach_to_page',
  ) => {
    if (!activeBook) return;
    setUpdatingAssetId(item.id);
    try {
      const updated = await updateIllustrationStatus(accessToken, activeBook.id, item.id, {
        action,
        plan_page_id:
          action === 'attach_to_page' || action === 'approve'
            ? attachPageId || item.plan_page_id || null
            : undefined,
        placement_mode:
          action === 'attach_to_page' || action === 'approve' ? attachPlacement : undefined,
      });
      setIllustrations((prev) =>
        prev.map((row) => {
          if (row.id === updated.id) return { ...row, ...updated };
          if (
            (action === 'approve' || action === 'attach_to_page') &&
            updated.plan_page_id &&
            row.plan_page_id === updated.plan_page_id &&
            row.asset_kind === updated.asset_kind
          ) {
            return { ...row, is_current_approved: false };
          }
          return row;
        }),
      );
      showNotice(
        'success',
        action === 'attach_to_page'
          ? `Approved and attached "${item.title}" to page element.`
          : `Updated status to ${APPROVAL_STATUS_LABELS[updated.approval_status]}.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not update illustration status.');
    } finally {
      setUpdatingAssetId(null);
    }
  };

  const handleDeleteAsset = async (item: IllustrationRecord) => {
    if (!activeBook) return;
    setUpdatingAssetId(item.id);
    try {
      await deleteIllustrationAsset(accessToken, activeBook.id, item.id);
      setIllustrations((prev) => prev.filter((row) => row.id !== item.id));
      setCompareIds((prev) => prev.filter((id) => id !== item.id));
      if (selectedId === item.id) {
        const next = illustrations.find((row) => row.id !== item.id);
        setSelectedId(next?.id ?? null);
      }
      showNotice('success', `Deleted "${item.title}".`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not delete illustration.');
    } finally {
      setUpdatingAssetId(null);
    }
  };

  const handleCreateCollection = async () => {
    if (!activeBook || !newCollectionName.trim()) return;
    setCreatingCollection(true);
    try {
      const created = await createIllustrationCollection(accessToken, activeBook.id, {
        name: newCollectionName.trim(),
        description: newCollectionDesc.trim(),
      });
      setCollections((prev) => [created, ...prev]);
      setNewCollectionName('');
      setNewCollectionDesc('');
      showNotice('success', `Created collection "${created.name}".`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not create collection.');
    } finally {
      setCreatingCollection(false);
    }
  };

  const handleApplyPresetToStyleForm = (presetKey: string) => {
    const preset = ILLUSTRATION_STYLE_PRESETS.find((p) => p.preset_key === presetKey);
    if (!preset) return;
    setEditingStyleId(null);
    setStyleForm({ ...preset });
  };

  const handleSaveStyle = async () => {
    if (!activeBook || !styleForm.name.trim()) {
      showNotice('warning', 'Style profile name is required.');
      return;
    }
    setSavingStyle(true);
    try {
      if (editingStyleId) {
        const updated = await updateIllustrationStyle(accessToken, activeBook.id, editingStyleId, styleForm);
        setStyles((prev) =>
          prev.map((s) =>
            s.id === updated.id ? updated : styleForm.is_default ? { ...s, is_default: false } : s,
          ),
        );
        showNotice('success', `Updated style profile "${updated.name}". Approved asset snapshots remain unchanged.`);
      } else {
        const created = await createIllustrationStyle(accessToken, activeBook.id, styleForm);
        setStyles((prev) => [
          created,
          ...prev.map((s) => (styleForm.is_default ? { ...s, is_default: false } : s)),
        ]);
        showNotice('success', `Saved style profile "${created.name}".`);
      }
      setEditingStyleId(null);
      setStyleForm(EMPTY_STYLE_FORM);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not save style profile.');
    } finally {
      setSavingStyle(false);
    }
  };

  const loadContinuityCharIntoForm = (char: ContinuityCharacter) => {
    setCharFormKey(toCharacterKey(char.name));
    setCharFormName(char.name);
    setCharFormDesc(char.role || '');
    setCharFormAppearance(char.description || '');
    setCharFormClothing('');
    setCharFormColors('');
    setCharFormAccessories('');
    setCharFormPersonality(char.traits || '');
    setCharFormVisualPrompt(char.description || char.important_facts || '');
    setCharFormRefIllId('');
  };

  const loadExistingRefIntoForm = (ref: CharacterVisualRefRecord) => {
    setCharFormKey(ref.character_key);
    setCharFormName(ref.name);
    setCharFormDesc(ref.description);
    setCharFormAppearance(ref.physical_appearance);
    setCharFormClothing(ref.clothing);
    setCharFormColors(ref.colors);
    setCharFormAccessories(ref.accessories);
    setCharFormPersonality(ref.personality);
    setCharFormVisualPrompt(ref.visual_prompt);
    setCharFormRefIllId(ref.reference_illustration_id ?? '');
  };

  const handleSaveCharRef = async () => {
    if (!activeBook || !charFormName.trim()) {
      showNotice('warning', 'Character name is required.');
      return;
    }
    const key = charFormKey.trim() || toCharacterKey(charFormName);
    setSavingCharRef(true);
    try {
      const created = await createCharacterVisualRef(accessToken, activeBook.id, {
        character_key: key,
        name: charFormName.trim(),
        description: charFormDesc.trim(),
        physical_appearance: charFormAppearance.trim(),
        clothing: charFormClothing.trim(),
        colors: charFormColors.trim(),
        accessories: charFormAccessories.trim(),
        personality: charFormPersonality.trim(),
        visual_prompt: charFormVisualPrompt.trim(),
        reference_illustration_id: charFormRefIllId || null,
      });
      setCharacterRefs((prev) => [created, ...prev]);
      showNotice('success', `Saved "${created.name}" v${created.version_number} (draft). Approve to make active.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not save character reference.');
    } finally {
      setSavingCharRef(false);
    }
  };

  const handleApproveCharRef = async (ref: CharacterVisualRefRecord) => {
    if (!activeBook) return;
    try {
      const approved = await approveCharacterVisualRef(accessToken, activeBook.id, ref.id);
      setCharacterRefs((prev) =>
        prev.map((r) => {
          if (r.id === approved.id) return approved;
          if (r.character_key === approved.character_key && r.is_current_approved) {
            return { ...r, approval_status: 'superseded', is_current_approved: false };
          }
          return r;
        }),
      );
      showNotice('success', `Approved "${approved.name}" v${approved.version_number} as active reference.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not approve character reference.');
    }
  };

  if (!activeBook) {
    return (
      <div className="bg-paper border border-border rounded-lg p-10 text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-ivory-deep border border-border mx-auto flex items-center justify-center">
          <ImageIcon className="w-6 h-6 text-ink-muted" />
        </div>
        <h2 className="font-display text-2xl text-ink">Select a book to open Illustration Lab</h2>
        <p className="text-sm text-ink-muted max-w-md mx-auto">
          Choose a book project from My Books so standalone illustrations, style profiles, character references, and page attachments stay scoped cleanly to that title.
        </p>
        <button
          type="button"
          onClick={() => setActiveNav('books')}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-ink text-paper text-sm font-medium hover:bg-ink/90 cursor-pointer"
        >
          <BookOpen className="w-4 h-4" />
          Go to My Books
        </button>
      </div>
    );
  }

  const aiReady = Boolean(accessToken && provider?.configured && provider.capabilities.generate);
  const densityClass =
    gridDensity === 'compact'
      ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
      : gridDensity === 'large'
        ? 'grid-cols-1 md:grid-cols-2'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-amber-deep">
            Phase 5 · Standalone Asset Workspace
          </p>
          <h1 className="font-display text-3xl text-ink mt-1">Illustration Lab</h1>
          <p className="text-sm text-ink-muted mt-1">
            {activeBook.title} · {activeBook.trim_size} ·{' '}
            {activeBook.interior_type.replace(/_/g, ' ')} · Never embeds text inside flat raster pages
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveNav('writer')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border bg-paper text-xs font-medium text-ink hover:bg-ivory-deep cursor-pointer"
          >
            <PenTool className="w-3.5 h-3.5" />
            AI Writer
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('designer')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border bg-paper text-xs font-medium text-ink hover:bg-ivory-deep cursor-pointer"
          >
            <LayoutTemplate className="w-3.5 h-3.5" />
            Page Designer
          </button>
          <button
            type="button"
            onClick={() => void refreshOverview()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border bg-paper text-xs font-medium text-ink hover:bg-ivory-deep cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Honest Provider & Compliance Notices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div
          className={`rounded-md border px-4 py-3 text-xs leading-relaxed flex items-start gap-2.5 ${
            aiReady
              ? 'bg-status-ok-bg border-status-ok/30 text-status-ok'
              : 'bg-status-warn-bg border-amber-rule text-status-warn'
          }`}
        >
          {aiReady ? (
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div>
            <span className="font-semibold">
              Image Provider: {provider?.provider ?? 'unconfigured'}
              {provider?.model && provider.model !== 'none' ? ` (${provider.model})` : ''}
            </span>
            <p className="mt-0.5 opacity-90">
              {provider?.costNotice ??
                'AI image generation requires a configured server-side paid provider key. Manual PNG/JPEG/WebP upload is always available.'}
            </p>
          </div>
        </div>

        <div className="rounded-md border border-border bg-paper px-4 py-3 text-xs leading-relaxed text-ink-muted flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-deep" />
          <div>
            <span className="font-semibold text-ink">Licensing &amp; Consistency Notice</span>
            <p className="mt-0.5">
              Automated QC checks only technical file properties (format, dimensions, DPI, duplicates). Human review is required for originality, commercial rights, KDP AI-content disclosures, and character likeness consistency.
            </p>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 border-b border-border overflow-x-auto">
        {(
          [
            { id: 'gallery', label: 'Gallery', icon: ImageIcon, count: illustrations.length },
            { id: 'studio', label: 'Studio & Upload', icon: Sparkles },
            { id: 'styles', label: 'Styles', icon: Palette, count: styles.length },
            { id: 'characters', label: 'Characters', icon: Users, count: groupedCharacterRefs.length },
            { id: 'usage', label: 'Usage & Limits', icon: Layers },
          ] as { id: LabTab; label: string; icon: typeof ImageIcon; count?: number }[]
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'border-ink text-ink'
                  : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
              {typeof item.count === 'number' && (
                <span className="font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded bg-ivory-deep text-ink-muted">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: GALLERY */}
      {tab === 'gallery' && (
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="bg-paper border border-border rounded-lg p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5">
              <div className="relative md:col-span-2">
                <Search className="w-4 h-4 text-ink-muted absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search titles, prompts, tags…"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-ivory border border-border rounded-md focus:outline-none focus:border-ink"
                />
              </div>

              <select
                value={filterPageId}
                onChange={(e) => setFilterPageId(e.target.value)}
                className="px-3 py-2 text-sm bg-ivory border border-border rounded-md focus:outline-none focus:border-ink"
              >
                <option value="">All pages</option>
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    P.{p.page_number} — {p.title}
                  </option>
                ))}
              </select>

              <select
                value={filterCharKey}
                onChange={(e) => setFilterCharKey(e.target.value)}
                className="px-3 py-2 text-sm bg-ivory border border-border rounded-md focus:outline-none focus:border-ink"
              >
                <option value="">All characters</option>
                {uniqueCharacterKeys.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>

              <select
                value={filterKind}
                onChange={(e) => setFilterKind(e.target.value)}
                className="px-3 py-2 text-sm bg-ivory border border-border rounded-md focus:outline-none focus:border-ink"
              >
                <option value="">All kinds</option>
                {(Object.keys(ASSET_KIND_LABELS) as IllustrationAssetKind[]).map((k) => (
                  <option key={k} value={k}>
                    {ASSET_KIND_LABELS[k]}
                  </option>
                ))}
              </select>

              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="px-3 py-2 text-sm bg-ivory border border-border rounded-md focus:outline-none focus:border-ink"
              >
                <option value="">All statuses</option>
                {(Object.keys(APPROVAL_STATUS_LABELS) as IllustrationApprovalStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {APPROVAL_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={filterCollectionId}
                  onChange={(e) => setFilterCollectionId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-ivory border border-border rounded-md focus:outline-none focus:border-ink"
                >
                  <option value="">All collections</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>

                <div className="inline-flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newCollectionName}
                    onChange={(e) => setNewCollectionName(e.target.value)}
                    placeholder="New collection name…"
                    className="px-2.5 py-1.5 text-xs bg-ivory border border-border rounded-md w-40"
                  />
                  <input
                    type="text"
                    value={newCollectionDesc}
                    onChange={(e) => setNewCollectionDesc(e.target.value)}
                    placeholder="Notes (optional)"
                    className="px-2.5 py-1.5 text-xs bg-ivory border border-border rounded-md w-36 hidden sm:block"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateCollection()}
                    disabled={!newCollectionName.trim() || creatingCollection}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-md border border-border bg-paper hover:bg-ivory-deep cursor-pointer disabled:opacity-50"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {compareIds.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => setShowComparePanel((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border border-amber-rule bg-status-warn-bg text-status-warn cursor-pointer"
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                    {showComparePanel ? 'Hide Compare' : `Compare (${compareIds.length})`}
                  </button>
                )}

                <div className="inline-flex rounded-md border border-border overflow-hidden text-xs">
                  {(['compact', 'standard', 'large'] as GridDensity[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setGridDensity(d)}
                      className={`px-2.5 py-1 capitalize cursor-pointer ${
                        gridDensity === d ? 'bg-ink text-paper' : 'bg-paper text-ink-muted hover:text-ink'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Compare Alternatives Panel */}
          {showComparePanel && compareItems.length >= 2 && (
            <div className="bg-paper border border-amber-rule rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg text-ink">Side-by-Side Comparison</h3>
                <button
                  type="button"
                  onClick={() => {
                    setCompareIds([]);
                    setShowComparePanel(false);
                  }}
                  className="text-xs text-ink-muted hover:text-ink cursor-pointer"
                >
                  Clear selection
                </button>
              </div>
              <div className={`grid gap-4 ${compareItems.length === 3 ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1 md:grid-cols-2'}`}>
                {compareItems.map((item) => {
                  const src = getAssetPreviewSrc(item);
                  return (
                    <div key={item.id} className="border border-border rounded-md p-3 bg-ivory space-y-2">
                      <div className="aspect-square bg-paper border border-border rounded flex items-center justify-center overflow-hidden">
                        {src ? (
                          <img src={src} alt={item.title} className="w-full h-full object-contain" />
                        ) : (
                          <ImageIcon className="w-8 h-8 text-ink-muted" />
                        )}
                      </div>
                      <p className="text-sm font-medium text-ink truncate">{item.title}</p>
                      <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                        v{item.version_number} · {item.width_px ?? '?'}×{item.height_px ?? '?'} px ·{' '}
                        {item.resolution_dpi ?? '?'} DPI · {APPROVAL_STATUS_LABELS[item.approval_status]}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleAssetStatusAction(item, 'approve')}
                        disabled={updatingAssetId === item.id || (item.validation_report?.errorCount ?? 0) > 0}
                        className="w-full px-3 py-1.5 text-xs rounded-md bg-ink text-paper hover:bg-ink/90 cursor-pointer disabled:opacity-50"
                      >
                        Approve This Version
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Main Grid + Detail Panel */}
          {filteredIllustrations.length === 0 ? (
            <div className="bg-paper border border-border rounded-lg p-12 text-center space-y-3">
              <ImageIcon className="w-10 h-10 text-ink-muted mx-auto" />
              <h3 className="font-display text-xl text-ink">No illustrations yet</h3>
              <p className="text-sm text-ink-muted max-w-md mx-auto">
                Upload PNG, JPEG, or WebP artwork — or configure a paid server-side image provider to generate standalone illustrations.
              </p>
              <button
                type="button"
                onClick={() => setTab('studio')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-ink text-paper text-sm font-medium hover:bg-ink/90 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Open Studio &amp; Upload
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
              <div className={`xl:col-span-2 grid gap-4 ${densityClass}`}>
                {filteredIllustrations.map((item) => {
                  const src = getAssetPreviewSrc(item);
                  const isSelected = item.id === selectedId;
                  const inCompare = compareIds.includes(item.id);
                  const page = pages.find((p) => p.id === item.plan_page_id);
                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={`group rounded-lg border bg-paper overflow-hidden cursor-pointer transition-colors ${
                        isSelected ? 'border-ink ring-1 ring-ink' : 'border-border hover:border-border-strong'
                      }`}
                    >
                      <div className="aspect-square bg-ivory-deep flex items-center justify-center overflow-hidden relative">
                        {src ? (
                          <img src={src} alt={item.title} className="w-full h-full object-contain" />
                        ) : (
                          <div className="text-center text-ink-muted p-4">
                            <ImageIcon className="w-8 h-8 mx-auto mb-1" />
                            <span className="text-[11px] font-mono">No preview URL</span>
                          </div>
                        )}
                        <span
                          className={`absolute top-2 left-2 px-2 py-0.5 rounded text-[10px] font-medium border ${statusBadgeClass(item.approval_status)}`}
                        >
                          {APPROVAL_STATUS_LABELS[item.approval_status]}
                        </span>
                        <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums bg-paper/90 border border-border text-ink">
                          v{item.version_number}
                        </span>
                      </div>

                      <div className="p-3 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-medium text-ink leading-snug line-clamp-1">
                            {item.title}
                          </p>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCompare(item.id);
                            }}
                            title="Toggle comparison"
                            className={`p-1 rounded border text-[10px] cursor-pointer shrink-0 ${
                              inCompare
                                ? 'bg-status-warn-bg border-amber-rule text-status-warn'
                                : 'bg-ivory border-border text-ink-muted hover:text-ink'
                            }`}
                          >
                            <Columns2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-ink-muted tabular-nums">
                          <span>{PROVENANCE_BADGE_LABELS[item.provenance]}</span>
                          <span>·</span>
                          <span>{item.width_px ?? '?'}×{item.height_px ?? '?'}</span>
                          <span>·</span>
                          <span>{formatFileSize(item.file_size_bytes)}</span>
                          {page && (
                            <>
                              <span>·</span>
                              <span className="text-amber-deep">P.{page.page_number}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Detail Panel */}
              {selectedIllustration && (
                <div className="bg-paper border border-border rounded-lg p-5 space-y-5 xl:sticky xl:top-20">
                  <div className="aspect-square bg-ivory-deep border border-border rounded-md overflow-hidden flex items-center justify-center">
                    {getAssetPreviewSrc(selectedIllustration) ? (
                      <img
                        src={getAssetPreviewSrc(selectedIllustration)!}
                        alt={selectedIllustration.title}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <div className="text-center text-ink-muted p-6">
                        <ImageIcon className="w-10 h-10 mx-auto mb-2" />
                        <p className="text-xs">Private storage asset (no signed URL available).</p>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border ${statusBadgeClass(selectedIllustration.approval_status)}`}
                      >
                        {APPROVAL_STATUS_LABELS[selectedIllustration.approval_status]}
                      </span>
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                        v{selectedIllustration.version_number} · {selectedIllustration.action_type.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <h2 className="font-display text-xl text-ink pt-1">{selectedIllustration.title}</h2>
                    <p className="text-xs text-ink-muted">
                      {ASSET_KIND_LABELS[selectedIllustration.asset_kind]} ·{' '}
                      {PLACEMENT_MODE_LABELS[selectedIllustration.placement_mode]} ·{' '}
                      {PROVENANCE_BADGE_LABELS[selectedIllustration.provenance]}
                    </p>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs border-y border-border py-3 font-mono tabular-nums">
                    <div>
                      <dt className="text-ink-muted">Dimensions</dt>
                      <dd className="text-ink">
                        {selectedIllustration.width_px ?? '?'}×{selectedIllustration.height_px ?? '?'} px
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Est. Print DPI</dt>
                      <dd className="text-ink">
                        {selectedIllustration.resolution_dpi ?? '?'} DPI
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Format</dt>
                      <dd className="text-ink">{selectedIllustration.mime_type}</dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">File Size</dt>
                      <dd className="text-ink">{formatFileSize(selectedIllustration.file_size_bytes)}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-ink-muted">Created</dt>
                      <dd className="text-ink">{formatRelativeDate(selectedIllustration.created_at)}</dd>
                    </div>
                    {selectedIllustration.style_snapshot && (
                      <div className="col-span-2">
                        <dt className="text-ink-muted">Frozen Style Snapshot</dt>
                        <dd className="text-ink font-sans">
                          {String((selectedIllustration.style_snapshot as { name?: string }).name ?? 'Custom snapshot')}
                        </dd>
                      </div>
                    )}
                  </dl>

                  {/* Attach / Approve Controls */}
                  <div className="space-y-2.5">
                    <label className="block text-xs font-medium text-ink">
                      Target Page Attachment (optional)
                    </label>
                    <select
                      value={attachPageId}
                      onChange={(e) => setAttachPageId(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-ivory border border-border rounded-md"
                    >
                      <option value="">No specific page (library asset)</option>
                      {pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          Page {p.page_number}: {p.title}
                        </option>
                      ))}
                    </select>
                    <select
                      value={attachPlacement}
                      onChange={(e) => setAttachPlacement(e.target.value as IllustrationPlacementMode)}
                      className="w-full px-3 py-2 text-xs bg-ivory border border-border rounded-md"
                    >
                      {(Object.keys(PLACEMENT_MODE_LABELS) as IllustrationPlacementMode[]).map((m) => (
                        <option key={m} value={m}>
                          Placement: {PLACEMENT_MODE_LABELS[m]}
                        </option>
                      ))}
                    </select>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleAssetStatusAction(
                            selectedIllustration,
                            attachPageId ? 'attach_to_page' : 'approve',
                          )
                        }
                        disabled={
                          updatingAssetId === selectedIllustration.id ||
                          (selectedIllustration.validation_report?.errorCount ?? 0) > 0
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-ink text-paper text-xs font-medium hover:bg-ink/90 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {attachPageId ? 'Approve & Attach' : 'Approve'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAssetStatusAction(selectedIllustration, 'in_review')}
                        disabled={updatingAssetId === selectedIllustration.id}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-border bg-paper text-xs font-medium text-ink hover:bg-ivory-deep cursor-pointer disabled:opacity-50"
                      >
                        In Review
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAssetStatusAction(selectedIllustration, 'reject')}
                        disabled={updatingAssetId === selectedIllustration.id}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-status-err/30 bg-status-err-bg text-xs font-medium text-status-err hover:opacity-90 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAsset(selectedIllustration)}
                        disabled={
                          updatingAssetId === selectedIllustration.id ||
                          selectedIllustration.approval_status === 'approved' ||
                          selectedIllustration.is_current_approved
                        }
                        title={
                          selectedIllustration.approval_status === 'approved'
                            ? 'Approved illustrations cannot be deleted directly'
                            : 'Delete illustration'
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-border bg-paper text-xs font-medium text-ink-muted hover:text-status-err hover:border-status-err/40 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>

                  {/* Quick Edit / Variation Actions */}
                  <div className="space-y-2 border-t border-border pt-3">
                    <p className="text-[11px] font-mono uppercase tracking-wider text-ink-muted">
                      Non-Destructive Iterations
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          'regenerate',
                          'alternative',
                          'change_style',
                          'change_background',
                          'change_composition',
                          'change_pose',
                          'adjust_colors',
                          'simplify_details',
                        ] as IllustrationGenerateAction[]
                      ).map((act) => (
                        <button
                          key={act}
                          type="button"
                          onClick={() => startVariationFromAsset(selectedIllustration, act)}
                          className="px-2 py-1 text-[11px] rounded border border-border bg-ivory hover:border-ink text-ink cursor-pointer"
                        >
                          {act.replace(/_/g, ' ')}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* QC Findings */}
                  {selectedIllustration.validation_report && (
                    <div className="space-y-3 border-t border-border pt-3">
                      <p className="text-[11px] font-mono uppercase tracking-wider text-ink-muted">
                        Quality Checks
                      </p>

                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold text-ink">Automated Technical</p>
                        {selectedIllustration.validation_report.findings
                          .filter((f) => f.kind === 'automated_technical')
                          .map((f) => (
                            <div
                              key={f.id}
                              className={`text-[11px] px-2.5 py-1.5 rounded border ${
                                f.severity === 'error'
                                  ? 'bg-status-err-bg border-status-err/30 text-status-err'
                                  : f.severity === 'warning'
                                    ? 'bg-status-warn-bg border-amber-rule text-status-warn'
                                    : 'bg-status-ok-bg border-status-ok/30 text-status-ok'
                              }`}
                            >
                              <span className="font-semibold">{f.label}:</span> {f.message}
                            </div>
                          ))}
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold text-ink">Human Review Required</p>
                        {selectedIllustration.validation_report.findings
                          .filter((f) => f.kind === 'human_review')
                          .map((f) => (
                            <div
                              key={f.id}
                              className="text-[11px] px-2.5 py-1.5 rounded border border-border bg-ivory text-ink-muted"
                            >
                              <span className="font-semibold text-ink">{f.label}:</span> {f.message}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  {/* Version History */}
                  {versionHistoryForSelected.length > 1 && (
                    <div className="space-y-2 border-t border-border pt-3">
                      <p className="text-[11px] font-mono uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5" />
                        Version History ({versionHistoryForSelected.length})
                      </p>
                      <div className="space-y-1.5">
                        {versionHistoryForSelected.map((ver) => (
                          <button
                            key={ver.id}
                            type="button"
                            onClick={() => setSelectedId(ver.id)}
                            className={`w-full flex items-center justify-between text-left px-2.5 py-1.5 rounded border text-xs cursor-pointer ${
                              ver.id === selectedIllustration.id
                                ? 'bg-ivory-deep border-ink text-ink'
                                : 'bg-paper border-border text-ink-muted hover:text-ink'
                            }`}
                          >
                            <span className="font-mono tabular-nums">
                              v{ver.version_number} · {ver.action_type.replace(/_/g, ' ')}
                            </span>
                            <span>{APPROVAL_STATUS_LABELS[ver.approval_status]}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: STUDIO & UPLOAD */}
      {tab === 'studio' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2 bg-paper border border-border rounded-lg p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 border-b border-border pb-3">
              <div>
                <h2 className="font-display text-2xl text-ink">Structured Prompt Composer</h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Compose focused standalone illustration briefs linked to your plan, style profile, and character reference.
                </p>
              </div>
              {studioParentId && (
                <button
                  type="button"
                  onClick={() => setStudioParentId(null)}
                  className="text-xs px-2.5 py-1 rounded border border-amber-rule bg-status-warn-bg text-status-warn cursor-pointer"
                >
                  Clear parent version
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink mb-1">Illustration Title</label>
                <input
                  type="text"
                  value={studioTitle}
                  onChange={(e) => setStudioTitle(e.target.value)}
                  placeholder="e.g. Benny the Bear discovering a sunlit treehouse"
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md focus:outline-none focus:border-ink"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink mb-1">Link to Planned Page</label>
                <select
                  value={studioPageId}
                  onChange={(e) => applyPageContextToStudio(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                >
                  <option value="">Standalone library asset</option>
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      Page {p.page_number}: {p.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-ink mb-1">Collection</label>
                <select
                  value={studioCollectionId}
                  onChange={(e) => setStudioCollectionId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                >
                  <option value="">None</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-ink mb-1">Asset Kind</label>
                <select
                  value={studioAssetKind}
                  onChange={(e) => setStudioAssetKind(e.target.value as IllustrationAssetKind)}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                >
                  {(Object.keys(ASSET_KIND_LABELS) as IllustrationAssetKind[]).map((k) => (
                    <option key={k} value={k}>
                      {ASSET_KIND_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-ink mb-1">Placement Mode</label>
                <select
                  value={studioPlacementMode}
                  onChange={(e) => setStudioPlacementMode(e.target.value as IllustrationPlacementMode)}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                >
                  {(Object.keys(PLACEMENT_MODE_LABELS) as IllustrationPlacementMode[]).map((m) => (
                    <option key={m} value={m}>
                      {PLACEMENT_MODE_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-ink mb-1">Style Profile</label>
                <select
                  value={studioStyleId}
                  onChange={(e) => setStudioStyleId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                >
                  <option value="">No style profile</option>
                  {styles.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}{s.is_default ? ' (Default)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-ink mb-1">Character Visual Reference</label>
                <select
                  value={studioCharRefId}
                  onChange={(e) => setStudioCharRefId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                >
                  <option value="">None</option>
                  {characterRefs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} (v{r.version_number}{r.is_current_approved ? ' · Approved' : ' · Draft'})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedPage && (
              <div className="rounded-md border border-border bg-ivory p-3.5 text-xs space-y-1.5">
                <p className="font-mono text-[10px] uppercase tracking-wider text-amber-deep">
                  Read-Only Page Context · Page {selectedPage.page_number}
                </p>
                <p className="text-ink font-medium">{selectedPage.title}</p>
                {acceptedDraftForSelectedPage?.structured_content?.illustration_cue && (
                  <p className="text-ink-muted">
                    <span className="font-semibold text-ink">AI Writer Illustration Cue:</span>{' '}
                    {acceptedDraftForSelectedPage.structured_content.illustration_cue}
                  </p>
                )}
                {acceptedDraftForSelectedPage?.plain_text_summary && (
                  <p className="text-ink-muted line-clamp-3">
                    {acceptedDraftForSelectedPage.plain_text_summary}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink mb-1">Main Subject *</label>
                <input
                  type="text"
                  value={promptSpec.subject}
                  onChange={(e) => setPromptSpec({ ...promptSpec, subject: e.target.value })}
                  placeholder="Describe the focal subject clearly"
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Scene</label>
                <input
                  type="text"
                  value={promptSpec.scene}
                  onChange={(e) => setPromptSpec({ ...promptSpec, scene: e.target.value })}
                  placeholder="Cozy meadow clearing"
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Action / Pose</label>
                <input
                  type="text"
                  value={promptSpec.action}
                  onChange={(e) => setPromptSpec({ ...promptSpec, action: e.target.value })}
                  placeholder="Waving gently with a smile"
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Composition</label>
                <input
                  type="text"
                  value={promptSpec.composition}
                  onChange={(e) => setPromptSpec({ ...promptSpec, composition: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Camera Angle</label>
                <input
                  type="text"
                  value={promptSpec.camera_angle}
                  onChange={(e) => setPromptSpec({ ...promptSpec, camera_angle: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Environment</label>
                <input
                  type="text"
                  value={promptSpec.environment}
                  onChange={(e) => setPromptSpec({ ...promptSpec, environment: e.target.value })}
                  placeholder="Tall ferns, pebbles, wildflowers"
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Palette Override</label>
                <input
                  type="text"
                  value={promptSpec.palette}
                  onChange={(e) => setPromptSpec({ ...promptSpec, palette: e.target.value })}
                  placeholder="Optional palette override"
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Lighting</label>
                <input
                  type="text"
                  value={promptSpec.lighting}
                  onChange={(e) => setPromptSpec({ ...promptSpec, lighting: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink mb-1">Background</label>
                <input
                  type="text"
                  value={promptSpec.background}
                  onChange={(e) => setPromptSpec({ ...promptSpec, background: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink mb-1">Negative Instructions (comma-separated)</label>
                <input
                  type="text"
                  value={negativePrompt}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  placeholder="extra hats, dark shadows, cluttered foliage"
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink mb-1">Full Prompt Override (optional)</label>
                <textarea
                  rows={2}
                  value={customPromptOverride}
                  onChange={(e) => setCustomPromptOverride(e.target.value)}
                  placeholder="Leave blank to use the composed structured prompt below."
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink mb-1">Tags (comma-separated)</label>
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="forest, chapter-1, hero-art"
                  className="w-full px-3 py-2 text-sm bg-ivory border border-border rounded-md"
                />
              </div>
            </div>

            <div className="rounded-md border border-border bg-ivory p-3 space-y-1">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                Preview of Final Prompt Sent to Provider
              </p>
              <pre className="text-[11px] text-ink whitespace-pre-wrap font-mono leading-relaxed max-h-40 overflow-y-auto">
                {liveComposedPrompt.prompt}
              </pre>
            </div>

            {/* AI Generation Action Row */}
            <div className="border-t border-border pt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Action</label>
                  <select
                    value={studioAction}
                    onChange={(e) => setStudioAction(e.target.value as IllustrationGenerateAction)}
                    className="w-full px-3 py-2 text-xs bg-ivory border border-border rounded-md"
                  >
                    {ILLUSTRATION_ACTIONS.map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Aspect Ratio</label>
                  <select
                    value={studioAspectRatio}
                    onChange={(e) => setStudioAspectRatio(e.target.value as IllustrationAspectRatio)}
                    className="w-full px-3 py-2 text-xs bg-ivory border border-border rounded-md"
                  >
                    {(provider?.capabilities.aspectRatios ?? ['1:1', '3:4', '4:3']).map((ar) => (
                      <option key={ar} value={ar}>
                        {ar}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Output Size</label>
                  <select
                    value={studioSize}
                    onChange={(e) => setStudioSize(e.target.value as IllustrationSize)}
                    className="w-full px-3 py-2 text-xs bg-ivory border border-border rounded-md"
                  >
                    {(provider?.capabilities.sizes ?? ['1K']).map((sz) => (
                      <option key={sz} value={sz}>
                        {sz}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {!provider?.capabilities.supportsTransparentBackground && (
                <p className="text-[11px] text-ink-muted">
                  Transparent PNG output is not supported by the installed SDK/provider configuration; generated artwork uses solid/white backgrounds.
                </p>
              )}

              <button
                type="button"
                onClick={() => void handleGenerateSubmit()}
                disabled={!aiReady || generating}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-ink text-paper text-sm font-medium hover:bg-ink/90 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Sparkles className="w-4 h-4" />
                {generating
                  ? 'Generating…'
                  : aiReady
                    ? 'Generate Illustration'
                    : 'AI Generation Unavailable (Configure Server Provider)'}
              </button>
            </div>
          </div>

          {/* Right Column: Manual Upload */}
          <div className="bg-paper border border-border rounded-lg p-6 space-y-4">
            <div>
              <h2 className="font-display text-xl text-ink">Manual Artwork Upload</h2>
              <p className="text-xs text-ink-muted mt-1">
                Upload verified PNG, JPEG, or WebP artwork (max 15 MB). Signatures, dimensions, SHA-256 duplicates, and estimated print DPI are checked automatically.
              </p>
            </div>

            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-border hover:border-ink rounded-lg p-5 text-center bg-ivory cursor-pointer transition-colors"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                className="hidden"
              />
              {uploadPreviewUrl ? (
                <img
                  src={uploadPreviewUrl}
                  alt="Upload preview"
                  className="max-h-56 mx-auto rounded border border-border object-contain"
                />
              ) : (
                <div className="space-y-2 py-4">
                  <Upload className="w-7 h-7 text-ink-muted mx-auto" />
                  <p className="text-xs font-medium text-ink">Click to select PNG, JPEG, or WebP</p>
                  <p className="text-[11px] text-ink-muted">Uses title, page, style, and tags on the left</p>
                </div>
              )}
            </div>

            {uploadFileName && (
              <p className="font-mono text-[11px] text-ink-muted truncate">
                Selected: {uploadFileName} ({uploadMime})
              </p>
            )}

            <button
              type="button"
              onClick={() => void handleUploadSubmit()}
              disabled={!uploadBase64 || uploading}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md border border-ink bg-paper text-ink text-sm font-medium hover:bg-ivory-deep cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-4 h-4" />
              {uploading ? 'Validating & Uploading…' : 'Upload to Book Library'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: STYLES */}
      {tab === 'styles' && (
        <div className="space-y-6">
          <div className="bg-paper border border-border rounded-lg p-5 space-y-3">
            <h2 className="font-display text-xl text-ink">Curated Style Presets</h2>
            <p className="text-xs text-ink-muted">
              Start from a children’s publishing preset and customize it for this book. Editing a style never mutates snapshots saved on previously approved illustrations.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {ILLUSTRATION_STYLE_PRESETS.map((preset) => (
                <div key={preset.preset_key} className="border border-border rounded-md p-3.5 bg-ivory space-y-2">
                  <p className="text-sm font-semibold text-ink">{preset.name}</p>
                  <p className="text-[11px] text-ink-muted line-clamp-2">{preset.color_palette}</p>
                  <p className="font-mono text-[10px] text-ink-muted">
                    {preset.complexity} · {preset.intended_age_group}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleApplyPresetToStyleForm(preset.preset_key)}
                    className="w-full px-3 py-1.5 text-xs rounded border border-border bg-paper hover:border-ink text-ink cursor-pointer"
                  >
                    Use as Template
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <div className="bg-paper border border-border rounded-lg p-5 space-y-3">
              <h3 className="font-display text-lg text-ink">
                {editingStyleId ? 'Edit Style Profile' : 'Create Book Style Profile'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-ink mb-1">Profile Name *</label>
                  <input
                    type="text"
                    value={styleForm.name}
                    onChange={(e) => setStyleForm({ ...styleForm, name: e.target.value })}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Complexity</label>
                  <select
                    value={styleForm.complexity}
                    onChange={(e) =>
                      setStyleForm({ ...styleForm, complexity: e.target.value as IllustrationComplexity })
                    }
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  >
                    <option value="simple">Simple</option>
                    <option value="balanced">Balanced</option>
                    <option value="detailed">Detailed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Intended Age Group</label>
                  <input
                    type="text"
                    value={styleForm.intended_age_group}
                    onChange={(e) => setStyleForm({ ...styleForm, intended_age_group: e.target.value })}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-ink mb-1">Color Palette</label>
                  <input
                    type="text"
                    value={styleForm.color_palette}
                    onChange={(e) => setStyleForm({ ...styleForm, color_palette: e.target.value })}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Line Weight</label>
                  <input
                    type="text"
                    value={styleForm.line_weight}
                    onChange={(e) => setStyleForm({ ...styleForm, line_weight: e.target.value })}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Texture</label>
                  <input
                    type="text"
                    value={styleForm.texture}
                    onChange={(e) => setStyleForm({ ...styleForm, texture: e.target.value })}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Shading</label>
                  <input
                    type="text"
                    value={styleForm.shading}
                    onChange={(e) => setStyleForm({ ...styleForm, shading: e.target.value })}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Background Treatment</label>
                  <input
                    type="text"
                    value={styleForm.background_treatment}
                    onChange={(e) => setStyleForm({ ...styleForm, background_treatment: e.target.value })}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-ink mb-1">Consistency Instructions</label>
                  <textarea
                    rows={2}
                    value={styleForm.consistency_instructions}
                    onChange={(e) => setStyleForm({ ...styleForm, consistency_instructions: e.target.value })}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <label className="sm:col-span-2 flex items-center gap-2 text-xs text-ink">
                  <input
                    type="checkbox"
                    checked={Boolean(styleForm.is_default)}
                    onChange={(e) => setStyleForm({ ...styleForm, is_default: e.target.checked })}
                  />
                  Set as default style profile for this book
                </label>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveStyle()}
                  disabled={savingStyle}
                  className="px-4 py-2 rounded-md bg-ink text-paper text-sm font-medium hover:bg-ink/90 cursor-pointer disabled:opacity-50"
                >
                  {editingStyleId ? 'Save Changes' : 'Save Style Profile'}
                </button>
                {editingStyleId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingStyleId(null);
                      setStyleForm(EMPTY_STYLE_FORM);
                    }}
                    className="px-4 py-2 rounded-md border border-border text-sm text-ink cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>

            <div className="bg-paper border border-border rounded-lg p-5 space-y-3">
              <h3 className="font-display text-lg text-ink">Saved Book Profiles ({styles.length})</h3>
              {styles.length === 0 ? (
                <p className="text-xs text-ink-muted py-4">
                  No style profiles saved yet. Pick a preset or create a custom profile.
                </p>
              ) : (
                <div className="space-y-3">
                  {styles.map((s) => (
                    <div key={s.id} className="border border-border rounded-md p-3.5 bg-ivory space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-ink">
                          {s.name}
                          {s.is_default && (
                            <span className="ml-2 font-mono text-[10px] px-1.5 py-0.5 rounded bg-status-ok-bg text-status-ok border border-status-ok/30">
                              Default
                            </span>
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStyleId(s.id);
                            setStyleForm({
                              name: s.name,
                              preset_key: s.preset_key,
                              color_palette: s.color_palette,
                              line_weight: s.line_weight,
                              texture: s.texture,
                              shading: s.shading,
                              background_treatment: s.background_treatment,
                              complexity: s.complexity,
                              intended_age_group: s.intended_age_group,
                              consistency_instructions: s.consistency_instructions,
                              is_default: s.is_default,
                            });
                          }}
                          className="text-xs text-ink underline cursor-pointer"
                        >
                          Edit
                        </button>
                      </div>
                      <p className="text-xs text-ink-muted">{s.color_palette || 'No palette set'}</p>
                      <p className="font-mono text-[10px] text-ink-muted">
                        {s.line_weight} · {s.complexity} · {s.intended_age_group}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CHARACTERS */}
      {tab === 'characters' && (
        <div className="space-y-6">
          <div className="rounded-md border border-border bg-paper px-4 py-3 text-xs text-ink-muted">
            <span className="font-semibold text-ink">Character Consistency Note:</span>{' '}
            Visual reference versions are immutable once saved and linked into prompts. AI image models cannot guarantee identical character likeness across generations — always inspect results side-by-side.
          </div>

          {continuityChars.length > 0 && (
            <div className="bg-paper border border-border rounded-lg p-5 space-y-3">
              <h3 className="font-display text-lg text-ink">Import from Continuity Bible (Phase 4)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {continuityChars.map((c) => (
                  <div key={c.id} className="border border-border rounded-md p-3 bg-ivory space-y-1.5">
                    <p className="text-sm font-semibold text-ink">{c.name}</p>
                    <p className="text-[11px] text-ink-muted line-clamp-2">{c.description || c.role}</p>
                    <button
                      type="button"
                      onClick={() => loadContinuityCharIntoForm(c)}
                      className="text-xs px-2.5 py-1 rounded border border-border bg-paper hover:border-ink cursor-pointer"
                    >
                      Load into Reference Form
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <div className="bg-paper border border-border rounded-lg p-5 space-y-3 text-sm">
              <h3 className="font-display text-lg text-ink">Create Character Reference Version</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Character Name *</label>
                  <input
                    type="text"
                    value={charFormName}
                    onChange={(e) => {
                      setCharFormName(e.target.value);
                      if (!charFormKey) setCharFormKey(toCharacterKey(e.target.value));
                    }}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Reference Key</label>
                  <input
                    type="text"
                    value={charFormKey}
                    onChange={(e) => setCharFormKey(e.target.value)}
                    placeholder="benny_bear"
                    className="w-full px-3 py-2 font-mono text-xs bg-ivory border border-border rounded-md"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-ink mb-1">Physical Appearance</label>
                  <textarea
                    rows={2}
                    value={charFormAppearance}
                    onChange={(e) => setCharFormAppearance(e.target.value)}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Clothing</label>
                  <input
                    type="text"
                    value={charFormClothing}
                    onChange={(e) => setCharFormClothing(e.target.value)}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Signature Colors</label>
                  <input
                    type="text"
                    value={charFormColors}
                    onChange={(e) => setCharFormColors(e.target.value)}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Accessories</label>
                  <input
                    type="text"
                    value={charFormAccessories}
                    onChange={(e) => setCharFormAccessories(e.target.value)}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink mb-1">Personality / Mood</label>
                  <input
                    type="text"
                    value={charFormPersonality}
                    onChange={(e) => setCharFormPersonality(e.target.value)}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-ink mb-1">Visual Prompt Cue</label>
                  <textarea
                    rows={2}
                    value={charFormVisualPrompt}
                    onChange={(e) => setCharFormVisualPrompt(e.target.value)}
                    className="w-full px-3 py-2 bg-ivory border border-border rounded-md"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-ink mb-1">
                    Linked Reference Illustration (optional)
                  </label>
                  <select
                    value={charFormRefIllId}
                    onChange={(e) => setCharFormRefIllId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-ivory border border-border rounded-md"
                  >
                    <option value="">None</option>
                    {illustrations.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title} (v{i.version_number})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveCharRef()}
                disabled={savingCharRef}
                className="px-4 py-2 rounded-md bg-ink text-paper text-sm font-medium hover:bg-ink/90 cursor-pointer disabled:opacity-50"
              >
                {savingCharRef ? 'Saving…' : 'Save New Reference Version'}
              </button>
            </div>

            <div className="bg-paper border border-border rounded-lg p-5 space-y-4">
              <h3 className="font-display text-lg text-ink">
                Versioned Character References ({groupedCharacterRefs.length})
              </h3>
              {groupedCharacterRefs.length === 0 ? (
                <p className="text-xs text-ink-muted py-4">No character visual references yet.</p>
              ) : (
                groupedCharacterRefs.map(([key, versions]) => (
                  <div key={key} className="border border-border rounded-md p-3.5 bg-ivory space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-ink">{versions[0].name}</p>
                        <p className="font-mono text-[10px] text-ink-muted">{key}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => loadExistingRefIntoForm(versions[0])}
                        className="text-xs underline text-ink cursor-pointer"
                      >
                        New version
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {versions.map((v) => (
                        <div
                          key={v.id}
                          className="flex items-center justify-between gap-2 text-xs bg-paper border border-border rounded px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <span className="font-mono tabular-nums font-medium">v{v.version_number}</span>{' '}
                            <span className="text-ink-muted">· {v.approval_status}</span>
                            {v.physical_appearance && (
                              <p className="text-[11px] text-ink-muted truncate">{v.physical_appearance}</p>
                            )}
                          </div>
                          {!v.is_current_approved && (
                            <button
                              type="button"
                              onClick={() => void handleApproveCharRef(v)}
                              className="px-2 py-1 text-[11px] rounded bg-ink text-paper hover:bg-ink/90 cursor-pointer shrink-0"
                            >
                              Approve
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: USAGE & LIMITS */}
      {tab === 'usage' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-paper border border-border rounded-lg p-5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                User Images Today
              </p>
              <p className="font-mono text-2xl tabular-nums text-ink mt-1">
                {usage?.userCountToday ?? 0} / {usage?.maxImagesPerUserDay ?? 60}
              </p>
            </div>
            <div className="bg-paper border border-border rounded-lg p-5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                This Book Today
              </p>
              <p className="font-mono text-2xl tabular-nums text-ink mt-1">
                {usage?.bookCountToday ?? 0} / {usage?.maxImagesPerBookDay ?? 30}
              </p>
            </div>
            <div className="bg-paper border border-border rounded-lg p-5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                Estimated Cost Today
              </p>
              <p className="font-mono text-2xl tabular-nums text-ink mt-1">
                ${(usage?.estimatedCostTodayUsd ?? 0).toFixed(2)} / ${(usage?.maxDailyImageCostUsd ?? 10).toFixed(2)}
              </p>
              <p className="text-[11px] text-ink-muted mt-1">
                {provider?.pricingConfigured
                  ? 'Calculated from configured AI_IMAGE_COST_PER_IMAGE_USD.'
                  : 'Pricing rate not configured — verify actual billing in provider console.'}
              </p>
            </div>
          </div>

          <div className="bg-paper border border-border rounded-lg p-5 space-y-3">
            <h3 className="font-display text-lg text-ink">Provider Capabilities</h3>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <dt className="text-ink-muted">Provider</dt>
                <dd className="font-mono text-ink">{provider?.provider ?? 'unconfigured'}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">Model</dt>
                <dd className="font-mono text-ink">{provider?.model ?? 'none'}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">Transparent PNG</dt>
                <dd className="font-mono text-ink">
                  {provider?.capabilities.supportsTransparentBackground ? 'Supported' : 'Not available'}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">Sizes</dt>
                <dd className="font-mono text-ink">
                  {(provider?.capabilities.sizes ?? ['1K']).join(', ')}
                </dd>
              </div>
            </dl>
          </div>

          <div className="bg-paper border border-border rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-border">
              <h3 className="font-display text-lg text-ink">Recent Image Generation Ledger</h3>
            </div>
            {usageHistory.length === 0 ? (
              <p className="text-xs text-ink-muted p-6">No server-side image generation runs recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-ivory border-b border-border font-mono text-[10px] uppercase text-ink-muted">
                    <tr>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Model</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {usageHistory.map((row) => (
                      <tr key={row.id}>
                        <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap">
                          {formatRelativeDate(row.created_at)}
                        </td>
                        <td className="px-4 py-2.5 font-mono">{row.action_type}</td>
                        <td className="px-4 py-2.5 font-mono">{row.model_name}</td>
                        <td className="px-4 py-2.5 font-mono">{row.status}</td>
                        <td className="px-4 py-2.5 text-ink-muted max-w-xs truncate">
                          {row.prompt_summary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
