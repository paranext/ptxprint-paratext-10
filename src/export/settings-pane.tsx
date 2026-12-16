import papi, { logger } from '@papi/frontend';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  ComboBox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  Select,
  SelectBooksLocalizedStrings,
  SelectBooksPicker,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from 'platform-bible-react';
import { Ellipsis } from 'lucide-react';
import { getErrorMessage } from 'platform-bible-utils';
import type { ConfigSettings, Layout, LockResult, MiniSettings } from 'ptxprint';
import { FormEvent, ReactNode, useEffect, useId, useState } from 'react';
import type { ExportStringKey } from './strings';

/** PTXprint's view levels. Only Mini's settings are in the panel this cycle. */
export type ViewLevel = 'mini' | 'basic' | 'regular' | 'full';

const VIEW_LEVELS: { id: ViewLevel; key: ExportStringKey }[] = [
  { id: 'mini', key: '%ptxprint_viewLevel_mini%' },
  { id: 'basic', key: '%ptxprint_viewLevel_basic%' },
  { id: 'regular', key: '%ptxprint_viewLevel_regular%' },
  { id: 'full', key: '%ptxprint_viewLevel_full%' },
];

type TabId =
  | 'layout'
  | 'body'
  | 'fontsScript'
  | 'notesRefs'
  | 'headerFooter'
  | 'pictures'
  | 'peripherals'
  | 'diglot'
  | 'tabsBorders'
  | 'styles'
  | 'advanced'
  | 'viewEdit'
  | 'finishing'
  | 'publications'
  | 'help';

/** PTXprint's tabs, in its order, with the view level each first shows at */
const TABS: { id: TabId; key: ExportStringKey; level: ViewLevel }[] = [
  { id: 'layout', key: '%ptxprint_tab_layout%', level: 'mini' },
  { id: 'body', key: '%ptxprint_tab_body%', level: 'basic' },
  { id: 'fontsScript', key: '%ptxprint_tab_fontsScript%', level: 'mini' },
  { id: 'notesRefs', key: '%ptxprint_tab_notesRefs%', level: 'basic' },
  { id: 'headerFooter', key: '%ptxprint_tab_headerFooter%', level: 'basic' },
  { id: 'pictures', key: '%ptxprint_tab_pictures%', level: 'basic' },
  { id: 'peripherals', key: '%ptxprint_tab_peripherals%', level: 'basic' },
  { id: 'diglot', key: '%ptxprint_tab_diglot%', level: 'regular' },
  { id: 'tabsBorders', key: '%ptxprint_tab_tabsBorders%', level: 'regular' },
  { id: 'styles', key: '%ptxprint_tab_styles%', level: 'regular' },
  { id: 'advanced', key: '%ptxprint_tab_advanced%', level: 'regular' },
  { id: 'viewEdit', key: '%ptxprint_tab_viewEdit%', level: 'regular' },
  { id: 'finishing', key: '%ptxprint_tab_finishing%', level: 'basic' },
  { id: 'publications', key: '%ptxprint_tab_publications%', level: 'full' },
  { id: 'help', key: '%ptxprint_tab_help%', level: 'mini' },
];

function levelIndex(level: ViewLevel) {
  return VIEW_LEVELS.findIndex((viewLevel) => viewLevel.id === level);
}

/** PTXprint's page sizes, stored as PTXprint stores them */
const PAGE_SIZES = [
  '210mm, 297mm (A4)',
  '148mm, 210mm (A5)',
  '105mm, 148mm (A6)',
  '176mm, 250mm (B5)',
  '125mm, 176mm (B6)',
  '210mm, 280mm (PA4)',
  '140mm, 210mm (PA5)',
  '105mm, 140mm (PA6)',
  '8.5in, 11in (Letter)',
  '5.5in, 8.5in (1/2 Letter)',
  '5.25in, 8.25in (133x210mm)',
  '5.8in, 8.7in (147x221mm)',
  '6in, 9in (152x229mm)',
  '184.6mm, 271.6mm (A4 with cropmarks)',
  '165mm, 234mm (KBS max page)',
];

const MIN_FONT_SIZE = 2;
const MAX_FONT_SIZE = 36;

export const USER_MANUAL_URL = 'https://software.sil.org/ptxprint/learn/';
export const REFERENCE_DOCS_URL = 'https://github.com/sillsdev/ptx2pdf/tree/master/docs#readme';
export const FEEDBACK_URL = 'http://tiny.cc/ptxprintfeedback';

/** Ids of the controls a preflight message can send focus to */
export const CONTROL_IDS = {
  books: 'ptxprint-books',
  range: 'ptxprint-range',
  bodyFont: 'ptxprint-body-font',
  createPdf: 'ptxprint-create-pdf',
};

/** A problem found before PTXprint runs, and the control that fixes it */
export type Check = { title: string; body: string; controlId?: keyof typeof CONTROL_IDS };

export type SettingsPaneProps = {
  t: (key: ExportStringKey) => string;
  bookStrings: SelectBooksLocalizedStrings;
  /** The project's booksPresent setting */
  booksPresent: string;
  selectedBooks: string[];
  booksText: string;
  isFollowingEditor: boolean;
  editorBookName: string;
  onChangeBooks: (books: string[]) => void;
  onFollowEditor: () => void;

  rangeText: string;
  onChangeRange: (text: string) => void;
  /** The range can only be given for one book */
  isRangeEnabled: boolean;
  isRangeInvalid: boolean;
  rangeHelp: string;

  layouts: Layout[];
  config: string;
  onChangeConfig: (config: string) => void;
  viewLevel: ViewLevel;
  onChangeViewLevel: (level: ViewLevel) => void;
  /** `undefined` while loading */
  configSettings?: ConfigSettings;
  draft: MiniSettings;
  onChangeDraft: (change: Partial<MiniSettings>) => void;
  fonts: string[];
  tab: string;
  onChangeTab: (tab: string) => void;

  isDirty: boolean;
  isSaving: boolean;
  showSaved: boolean;
  onSave: () => void;
  createLabel: string;
  onCreatePdf: () => void;
  /** Shown next to Create PDF when it is chosen while a PDF is being made */
  busyNote?: string;
  check?: Check;
  error?: string;

  onReset: () => Promise<void>;
  onDelete: () => Promise<void>;
  onLock: (password: string) => Promise<LockResult>;
};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="tw:flex tw:flex-col tw:gap-3 tw:rounded-md tw:border tw:border-border tw:p-3">
      <legend className="tw:px-1 tw:text-sm tw:font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="tw:flex tw:flex-col tw:gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function CheckField({
  id,
  label,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="tw:flex tw:items-center tw:gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value: boolean | 'indeterminate') => onChange(value === true)}
      />
      <Label htmlFor={id} className={disabled ? 'tw:opacity-50' : undefined}>
        {label}
      </Label>
    </div>
  );
}

/** The base font size box. Keeps what is typed while it is not a size PTXprint takes. */
function FontSizeInput({
  id,
  value,
  onChange,
}: {
  id: string;
  value: number;
  onChange: (size: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((current) => (Number(current) === value ? current : String(value)));
  }, [value]);
  const size = Number(text);
  const isValid = text.trim() !== '' && size >= MIN_FONT_SIZE && size <= MAX_FONT_SIZE;
  return (
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      min={MIN_FONT_SIZE}
      max={MAX_FONT_SIZE}
      step={0.1}
      className="tw:w-24"
      value={text}
      aria-invalid={!isValid}
      onChange={(event) => {
        setText(event.target.value);
        const newSize = Number(event.target.value);
        if (event.target.value.trim() && newSize >= MIN_FONT_SIZE && newSize <= MAX_FONT_SIZE)
          onChange(newSize);
      }}
    />
  );
}

type ConfirmKind = 'reset' | 'delete' | 'lock';

/** Reset, Delete and Lock: each asks first */
function ConfirmDialog({
  kind,
  t,
  config,
  isLocked,
  onClose,
  onReset,
  onDelete,
  onLock,
}: {
  kind: ConfirmKind;
  t: SettingsPaneProps['t'];
  config: string;
  isLocked: boolean;
  onClose: () => void;
  onReset: SettingsPaneProps['onReset'];
  onDelete: SettingsPaneProps['onDelete'];
  onLock: SettingsPaneProps['onLock'];
}) {
  const passwordId = useId();
  const [password, setPassword] = useState('');
  const [isWrongPassword, setIsWrongPassword] = useState(false);
  const [isWorking, setIsWorking] = useState(false);

  const fill = (key: ExportStringKey) => t(key).replaceAll('{config}', config);
  let title: string;
  let body: string;
  let confirm: string;
  if (kind === 'reset') {
    title = fill('%ptxprint_reset_title%');
    body = fill('%ptxprint_reset_body%');
    confirm = t('%ptxprint_reset_confirm%');
  } else if (kind === 'delete') {
    title = fill('%ptxprint_delete_title%');
    body = fill('%ptxprint_delete_body%');
    confirm = t('%ptxprint_delete_confirm%');
  } else {
    title = fill(isLocked ? '%ptxprint_unlock_title%' : '%ptxprint_lock_title%');
    body = fill(isLocked ? '%ptxprint_unlock_body%' : '%ptxprint_lock_body%');
    confirm = t(isLocked ? '%ptxprint_unlock_confirm%' : '%ptxprint_lock_confirm%');
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (kind === 'lock' && !password) return;
    setIsWorking(true);
    try {
      if (kind === 'reset') await onReset();
      else if (kind === 'delete') await onDelete();
      else {
        const result = await onLock(password);
        if (result.wrongPassword) {
          setIsWrongPassword(true);
          return;
        }
      }
      onClose();
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open: boolean) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="tw:flex tw:flex-col tw:gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{body}</DialogDescription>
          </DialogHeader>
          {kind === 'lock' && (
            <Field id={passwordId} label={t('%ptxprint_password%')}>
              <Input
                id={passwordId}
                type="password"
                autoFocus
                value={password}
                aria-invalid={isWrongPassword}
                aria-describedby={isWrongPassword ? `${passwordId}-error` : undefined}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setIsWrongPassword(false);
                }}
              />
              {isWrongPassword && (
                <p id={`${passwordId}-error`} className="tw:text-sm tw:text-destructive">
                  {t('%ptxprint_wrongPassword%')}
                </p>
              )}
            </Field>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('%ptxprint_cancel%')}
            </Button>
            <Button
              type="submit"
              variant={kind === 'delete' ? 'destructive' : 'default'}
              disabled={isWorking || (kind === 'lock' && !password)}
            >
              {confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What to export, the configuration and its settings, and the buttons that act on them */
export default function SettingsPane({
  t,
  layouts,
  config,
  configSettings,
  draft,
  onChangeDraft,
  viewLevel,
  tab,
  onChangeTab,
  bookStrings,
  booksPresent,
  booksText,
  busyNote,
  check,
  createLabel,
  editorBookName,
  error,
  fonts,
  isDirty,
  isFollowingEditor,
  isRangeEnabled,
  isRangeInvalid,
  isSaving,
  onChangeBooks,
  onChangeConfig,
  onChangeRange,
  onChangeViewLevel,
  onCreatePdf,
  onDelete,
  onFollowEditor,
  onLock,
  onReset,
  onSave,
  rangeHelp,
  rangeText,
  selectedBooks,
  showSaved,
}: SettingsPaneProps) {
  const [confirm, setConfirm] = useState<ConfirmKind>();
  const ids = {
    config: useId(),
    pageSize: useId(),
    fontSize: useId(),
    twoColumns: useId(),
    verticalRule: useId(),
    templateNote: useId(),
    rangeHelp: useId(),
  };

  const configs = layouts.filter((layout) => layout.kind === 'config');
  const templates = layouts.filter((layout) => layout.kind === 'template');
  const layout = layouts.find((candidate) => candidate.id === config);
  const isTemplate = layout?.kind === 'template';
  const isDefault = config === 'Default';
  const exists = configSettings?.exists ?? false;
  const isLocked = configSettings?.locked ?? false;
  const isReadOnly = !configSettings || !exists || isLocked || isTemplate;

  let settingsNote: string | undefined;
  if (isTemplate) settingsNote = undefined;
  else if (configSettings && !exists) settingsNote = t('%ptxprint_noSettingsYet%');
  else if (isLocked) settingsNote = t('%ptxprint_locked_note%');

  const visibleTabs = TABS.filter(
    (candidate) => levelIndex(candidate.level) <= levelIndex(viewLevel),
  );
  const activeTab = visibleTabs.some((candidate) => candidate.id === tab) ? tab : 'layout';
  const pageSizes = PAGE_SIZES.includes(draft.pageSize)
    ? PAGE_SIZES
    : [draft.pageSize, ...PAGE_SIZES];

  const openUrl = (url: string) => {
    // Opens in the computer's browser
    papi.commands.sendCommand('platform.openWindow', url).catch((e) => {
      logger.warn(`PTXprint: could not open ${url}: ${getErrorMessage(e)}`);
    });
  };

  return (
    <div className="tw:flex tw:h-full tw:min-h-0 tw:flex-col">
      <div className="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col tw:gap-5 tw:overflow-y-auto tw:p-4">
        <section aria-labelledby="ptxprint-what" className="tw:flex tw:flex-col tw:gap-3">
          <h2 id="ptxprint-what" className="tw:text-base tw:font-semibold">
            {t('%ptxprint_whatToExport%')}
          </h2>
          <div className="tw:flex tw:flex-col tw:gap-1.5">
            <Label htmlFor={CONTROL_IDS.books}>{t('%ptxprint_books%')}</Label>
            <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
              <SelectBooksPicker
                id={CONTROL_IDS.books}
                availableBookInfo={booksPresent}
                selectedBookIds={selectedBooks}
                onChangeSelectedBookIds={onChangeBooks}
                localizedStrings={bookStrings}
                customSelectedText={booksText}
                buttonClassName="tw:min-w-48"
              />
              {!isFollowingEditor && (
                <Button variant="link" size="sm" onClick={onFollowEditor}>
                  {t('%ptxprint_books_this%').replaceAll('{book}', editorBookName)}
                </Button>
              )}
            </div>
          </div>
          <div className="tw:flex tw:flex-col tw:gap-1.5">
            <Label htmlFor={CONTROL_IDS.range}>{t('%ptxprint_range%')}</Label>
            <Input
              id={CONTROL_IDS.range}
              className="tw:w-48"
              value={isRangeEnabled ? rangeText : ''}
              placeholder={t('%ptxprint_range_placeholder%')}
              disabled={!isRangeEnabled}
              aria-invalid={isRangeEnabled && isRangeInvalid}
              aria-describedby={ids.rangeHelp}
              onChange={(event) => onChangeRange(event.target.value)}
            />
            <p
              id={ids.rangeHelp}
              className={
                isRangeEnabled && isRangeInvalid
                  ? 'tw:text-xs tw:text-destructive'
                  : 'tw:text-xs tw:text-muted-foreground'
              }
            >
              {isRangeEnabled ? rangeHelp : t('%ptxprint_range_oneBook%')}
            </p>
          </div>
        </section>

        <section aria-labelledby="ptxprint-config" className="tw:flex tw:flex-col tw:gap-3">
          <h2 id="ptxprint-config" className="tw:text-base tw:font-semibold">
            {t('%ptxprint_configuration%')}
          </h2>
          <div className="tw:flex tw:items-center tw:gap-2">
            <Select value={config} onValueChange={onChangeConfig}>
              <SelectTrigger
                id={ids.config}
                className="tw:min-w-48 tw:flex-1"
                aria-label={t('%ptxprint_configuration%')}
                aria-describedby={isTemplate ? ids.templateNote : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>{t('%ptxprint_configurations_group%')}</SelectLabel>
                  {configs.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
                {templates.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>{t('%ptxprint_templates_group%')}</SelectLabel>
                    {templates.map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={t('%ptxprint_configMenu_label%')}>
                  <Ellipsis aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{t('%ptxprint_viewLevel%')}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={viewLevel}
                  onValueChange={(value: string) => {
                    const level = VIEW_LEVELS.find((candidate) => candidate.id === value);
                    if (level) onChangeViewLevel(level.id);
                  }}
                >
                  {VIEW_LEVELS.map((level) => (
                    <DropdownMenuRadioItem key={level.id} value={level.id}>
                      {t(level.key)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={!exists || isLocked || isTemplate}
                  onSelect={() => setConfirm('reset')}
                >
                  {t('%ptxprint_reset%')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={isDefault || isTemplate || isLocked}
                  onSelect={() => setConfirm('delete')}
                >
                  {t('%ptxprint_delete%')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={isDefault || isTemplate || !exists}
                  onSelect={() => setConfirm('lock')}
                >
                  {t(isLocked ? '%ptxprint_unlock%' : '%ptxprint_lock%')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {isTemplate && (
            <p id={ids.templateNote} className="tw:text-xs tw:text-muted-foreground">
              {layout?.description ? `${layout.description} ` : ''}
              {t('%ptxprint_template_note%')}
            </p>
          )}
          {settingsNote && <p className="tw:text-sm tw:text-muted-foreground">{settingsNote}</p>}

          <Tabs value={activeTab} onValueChange={onChangeTab}>
            <TabsList className="tw:h-auto tw:w-full tw:flex-wrap tw:justify-start">
              {visibleTabs.map((candidate) => (
                <TabsTrigger key={candidate.id} value={candidate.id} className="tw:flex-none">
                  {t(candidate.key)}
                </TabsTrigger>
              ))}
            </TabsList>

            <TabsContent value="layout" className="tw:pt-3">
              <fieldset disabled={isReadOnly} className="tw:flex tw:flex-col tw:gap-4">
                <Group title={t('%ptxprint_group_pageSetup%')}>
                  <Field id={ids.pageSize} label={t('%ptxprint_pageSize%')}>
                    <Select
                      value={draft.pageSize}
                      disabled={isReadOnly}
                      onValueChange={(pageSize: string) => onChangeDraft({ pageSize })}
                    >
                      <SelectTrigger id={ids.pageSize} className="tw:w-full tw:max-w-72">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {pageSizes.map((size) => (
                          <SelectItem key={size} value={size}>
                            {size}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field id={ids.fontSize} label={t('%ptxprint_fontSize%')}>
                    <FontSizeInput
                      id={ids.fontSize}
                      value={draft.fontSize}
                      onChange={(fontSize) => onChangeDraft({ fontSize })}
                    />
                  </Field>
                </Group>
                <Group title={t('%ptxprint_group_twoColumn%')}>
                  <CheckField
                    id={ids.twoColumns}
                    label={t('%ptxprint_twoColumns%')}
                    checked={draft.twoColumns}
                    disabled={isReadOnly}
                    onChange={(twoColumns) => onChangeDraft({ twoColumns })}
                  />
                  <div className="tw:ps-6">
                    <CheckField
                      id={ids.verticalRule}
                      label={t('%ptxprint_verticalRule%')}
                      checked={draft.verticalRule}
                      disabled={isReadOnly || !draft.twoColumns}
                      onChange={(verticalRule) => onChangeDraft({ verticalRule })}
                    />
                  </div>
                </Group>
              </fieldset>
            </TabsContent>

            <TabsContent value="fontsScript" className="tw:pt-3">
              <Group title={t('%ptxprint_group_fonts%')}>
                <div className="tw:flex tw:flex-col tw:gap-1.5">
                  <Label htmlFor={CONTROL_IDS.bodyFont}>{t('%ptxprint_bodyFont%')}</Label>
                  <ComboBox<string>
                    id={CONTROL_IDS.bodyFont}
                    options={fonts}
                    value={draft.bodyFont || undefined}
                    onChange={(bodyFont: string) => onChangeDraft({ bodyFont })}
                    buttonPlaceholder={t('%ptxprint_bodyFont_placeholder%')}
                    textPlaceholder={t('%ptxprint_bodyFont_search%')}
                    commandEmptyMessage={t('%ptxprint_bodyFont_none%')}
                    isDisabled={isReadOnly}
                    ariaLabel={t('%ptxprint_bodyFont%')}
                    buttonClassName="tw:w-full tw:max-w-72"
                  />
                  {draft.bodyFont && !isReadOnly && (
                    <Button
                      variant="link"
                      size="sm"
                      className="tw:self-start tw:px-0"
                      onClick={() => onChangeDraft({ bodyFont: '' })}
                    >
                      {t('%ptxprint_bodyFont_auto%')}
                    </Button>
                  )}
                  <p className="tw:text-xs tw:text-muted-foreground">
                    {t('%ptxprint_bodyFont_note%')}
                  </p>
                </div>
              </Group>
            </TabsContent>

            <TabsContent value="help" className="tw:pt-3">
              <ul className="tw:flex tw:flex-col tw:items-start tw:gap-1">
                <li>
                  <Button
                    variant="link"
                    className="tw:px-0"
                    onClick={() => openUrl(USER_MANUAL_URL)}
                  >
                    {t('%ptxprint_userManual%')}
                  </Button>
                </li>
                <li>
                  <Button
                    variant="link"
                    className="tw:px-0"
                    onClick={() => openUrl(REFERENCE_DOCS_URL)}
                  >
                    {t('%ptxprint_referenceDocs%')}
                  </Button>
                </li>
              </ul>
            </TabsContent>

            {visibleTabs
              .filter((candidate) => !['layout', 'fontsScript', 'help'].includes(candidate.id))
              .map((candidate) => (
                <TabsContent key={candidate.id} value={candidate.id} className="tw:pt-3">
                  <p className="tw:text-sm tw:text-muted-foreground">
                    {t('%ptxprint_tab_notYet%')}
                  </p>
                </TabsContent>
              ))}
          </Tabs>
        </section>
      </div>

      <div className="tw:flex tw:flex-col tw:gap-2 tw:border-t tw:border-border tw:bg-background tw:p-3">
        {check && (
          <Alert role="alert">
            <AlertTitle>{check.title}</AlertTitle>
            <AlertDescription>{check.body}</AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
          <Button
            variant="link"
            size="sm"
            className="tw:me-auto tw:px-0"
            onClick={() => openUrl(FEEDBACK_URL)}
          >
            {t('%ptxprint_giveFeedback%')}
          </Button>
          <span role="status" className="tw:text-xs tw:text-muted-foreground">
            {busyNote ?? (showSaved ? t('%ptxprint_saved%') : '')}
          </span>
          <Button variant="outline" disabled={!isDirty || isReadOnly || isSaving} onClick={onSave}>
            {t('%ptxprint_save%')}
          </Button>
          <Button id={CONTROL_IDS.createPdf} onClick={onCreatePdf}>
            {createLabel}
          </Button>
        </div>
      </div>

      {confirm && (
        <ConfirmDialog
          kind={confirm}
          t={t}
          config={layout?.name ?? config}
          isLocked={isLocked}
          onClose={() => setConfirm(undefined)}
          onReset={onReset}
          onDelete={onDelete}
          onLock={onLock}
        />
      )}
    </div>
  );
}
