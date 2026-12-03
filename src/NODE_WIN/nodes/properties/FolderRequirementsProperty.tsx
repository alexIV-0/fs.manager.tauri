// FolderRequirementsProperty — редактор дерева требований к содержимому папки
// (controlType 'folderRequirements', нода `checkFolder`).
//
// Строка требования = «типы файла» + «= / >=» + «сколько». Типов может быть
// несколько (галками) — подходит файл любого из них. «Папка» — не галка, а
// отдельная кнопка: слот либо файл, либо подпапка, смешивать нельзя. В режиме
// папки у строки раскрывается вложенный такой же редактор — требования к
// содержимому той подпапки, на любую глубину.
//
// Почему всё дерево лежит в ОДНОМ свойстве, а не добавляется отдельными Property
// через «+» (как в AEprocess) — объяснено у `FolderRequirementRow` в
// definitions/types.ts: плоский список свойств ноды вложенность не выражает.
//
// Следствие: имя, подсказка и галочка «на сайте» у строки — её собственные поля,
// поэтому штатные `PropertyLabelEditor` / `EditableTooltip` / `ExposeToSiteToggle`
// здесь переиспользовать нельзя (они правят Property целиком). Переиспользован
// только `PropertyLabelEditor` — он принимает голые label/onSave. Остальные два
// повторены построчными мини-версиями ниже, намеренно в том же поведении и тех же
// иконках, чтобы строка формы читалась так же, как обычное свойство ноды.

import { memo, useCallback, useEffect, useState } from "react";
import { Button } from "@kit/ui/button";
import { cn } from "@kit/ui/cn";
import { Input } from "@kit/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@kit/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@kit/ui/tooltip";
import {
  CircleQuestionMark,
  Folder,
  Minus,
  Plus,
  Square,
  SquareCheck,
  Trash2,
} from "lucide-react";
import { nanoid } from "nanoid";
import {
  FOLDER_REQUIREMENT_FOLDER_TYPE,
  FolderRequirementRow,
  FolderRequirementsProperty,
  rowTypes,
} from "@/NODE_WIN/definitions/types";
import { useNodeContext } from "@/NODE_WIN/hooks/useNodeContext";
import { useUpdateFlow } from "@/NODE_WIN/hooks/useUpdateFlow";
import { typeOfFile_store } from "@/Store/MainWin/pathPattern_store";
import { MarkdownMiniEditor } from "@/components/markdown/MarkdownMiniEditor";
import DDMonly from "./DDMonly";
import ModalPropertyHeader from "./ModalPropertyHeader";
import PropertyLabelEditor from "./PropertyLabelEditor";
import { TooltipBody } from "./CustomTooltip";

// ── Подсказка при наведении ──────────────────────────────────────────────────
// Короткая подпись над кнопкой (была `Tooltip placement="top"` MUI). Содержимое — в
// портале, поэтому на него правило «без теней и анимаций в ноде» не распространяется.
function HintTooltip({
  title,
  children,
}: {
  title: string;
  children: React.ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" className="px-2 py-1 text-xs">
        {title}
      </TooltipContent>
    </Tooltip>
  );
}

// ── Условие сравнения ────────────────────────────────────────────────────────
// Состояний ровно два, поэтому это ПЕРЕКЛЮЧАТЕЛЬ, а не выпадающий список: список
// из двух пунктов стоит лишнего клика и открывает меню ради выбора, который всегда
// «другой». От выпадашки типов отделяется собственной рамкой — вертикальной черты
// между ними не нужно, она только дробит строку.
//
// При нуле условие закреплено на `>=`: «0 или больше» = «может быть, а может и не
// быть». «Ровно 0» сайт не принимает (lib/production/graph.ts), поэтому не даём его собрать.
function OpToggle({
  value,
  disabled,
  onChange,
}: {
  value: FolderRequirementRow["op"];
  disabled?: boolean;
  onChange: (v: FolderRequirementRow["op"]) => void;
}) {
  const next: FolderRequirementRow["op"] = value === ">=" ? "=" : ">=";
  const title = disabled
    ? "Необязательно: может быть, а может и не быть"
    : value === ">="
      ? "Не меньше указанного"
      : "Ровно столько";

  return (
    <HintTooltip title={title}>
      {/* span — чтобы подсказка показывалась и у выключенной кнопки */}
      <span className="inline-flex">
        <Button
          variant="ghost"
          size="sm"
          className="nodrag h-6 w-10 min-w-10 rounded border border-ws-5 px-0 font-mono text-[0.9375rem] leading-none text-ws-1 hover:border-ws-3 hover:bg-ws-hover hover:text-ws-1 disabled:border-ws-5/50 disabled:text-ws-4 disabled:opacity-100"
          disabled={disabled}
          onClick={() => onChange(next)}
        >
          {value}
        </Button>
      </span>
    </HintTooltip>
  );
}

function makeRow(defaultType: string): FolderRequirementRow {
  return {
    id: `req_${nanoid(5)}`,
    label: "",
    types: [defaultType],
    op: ">=",
    count: 1,
  };
}

/** Строка с новыми типами; устаревшее `type` при этом выбрасывается — граф переезжает на v2 при первой правке. */
function withTypes(
  row: FolderRequirementRow,
  types: string[],
): FolderRequirementRow {
  const { type: _legacy, ...rest } = row;
  return { ...rest, types };
}

// ── Подсказка строки ─────────────────────────────────────────────────────────
// Построчный двойник EditableTooltip: «?» и показывает, и правит. Кнопки
// «вернуть авторскую» здесь нет — у строки, заведённой пользователем, автора нет.
function RowTooltip({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const open = (e: React.MouseEvent<HTMLElement>) => {
    setDraft(value);
    setEditing(!value); // подсказки нет — сразу ввод
    setAnchorEl(e.currentTarget);
  };
  const close = () => {
    setAnchorEl(null);
    setEditing(false);
  };
  const save = () => {
    onChange(draft.trim());
    close();
  };

  return (
    <Popover
      open={Boolean(anchorEl)}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <HintTooltip title={value ? "Подсказка" : "Добавить подсказку"}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              "nodrag h-6 w-6 p-0 hover:bg-transparent hover:text-ws-3 [&_svg]:size-4",
              value ? "text-ws-4" : "text-ws-5",
            )}
            onClick={open}
          >
            <CircleQuestionMark size={16} strokeWidth={1} />
          </Button>
        </PopoverTrigger>
      </HintTooltip>

      {/* Не модальный: внутри редактор с собственными всплывающими окнами (цвет, ссылка) —
          модальный Radix отключил бы им мышь. Закрытие — Escape и клик снаружи. Фокус в поле
          ставит сам редактор (autoFocus), поэтому свой автофокус Radix выключен. */}
      <PopoverContent
        side="bottom"
        align="end"
        className="nodrag w-[420px] p-3"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {editing ? (
          <div className="flex flex-col gap-2">
            <span className="font-mono text-xs text-ws-3">
              // подсказка для того, кто заполняет папку (Markdown)
            </span>
            <MarkdownMiniEditor
              autoFocus
              value={draft}
              onChange={setDraft}
              minRows={4}
              maxRows={12}
              onSubmit={save}
              onCancel={close}
            />
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={save}>
                Сохранить
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={close}
                className="text-ws-3"
              >
                Отмена
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="max-h-[320px] overflow-y-auto text-[0.8125rem] leading-relaxed text-ws-2">
              <TooltipBody tooltip={value} />
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setEditing(true)}
              className="text-ws-3"
            >
              править
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

// ── Количество ───────────────────────────────────────────────────────────────
// Поле не может быть пустым по СМЫСЛУ, но может быть пустым во время ввода:
// иначе стереть «1» и набрать «12» невозможно — единица возвращается под пальцами.
// Поэтому пустая строка живёт в локальном состоянии, а наружу уходит только
// осмысленное число; нормализация к 0 — на blur, когда ввод закончен.
// Ноль = слот необязателен (см. OpToggle).
function RowCount({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));

  // Значение могло измениться снаружи (Undo/Redo) — подхватываем, пока поле не в фокусе.
  useEffect(() => {
    setText(String(value));
  }, [value]);

  // Единственная точка нормализации: и кнопки, и ручной ввод приходят сюда, поэтому
  // «меньше нуля» невозможно ни одним из путей.
  const commit = (n: number) => {
    const next = Math.max(0, Math.floor(n));
    setText(String(next));
    if (next !== value) onChange(next);
  };

  const handleBlur = () => {
    const parsed = parseInt(text, 10);
    commit(Number.isFinite(parsed) ? parsed : 0);
  };

  const stepClass =
    "nodrag h-[22px] w-[22px] rounded p-0 text-ws-3 hover:bg-ws-hover hover:text-ws-1 disabled:text-ws-5 disabled:opacity-100 [&_svg]:size-3.5";

  return (
    <div className="flex items-center gap-0.5">
      {/* На нуле минус гаснет: нижняя граница — часть смысла поля, а не проверка. */}
      <Button
        variant="ghost"
        size="icon"
        className={stepClass}
        disabled={value <= 0}
        onClick={() => commit(value - 1)}
      >
        <Minus size={14} />
      </Button>

      <Input
        value={text}
        onChange={(e) => {
          // Только цифры; пустая строка разрешена до blur — иначе стереть «1» и
          // набрать «12» невозможно, единица возвращается под пальцами.
          const raw = e.target.value.replace(/[^0-9]/g, "");
          setText(raw);
          const parsed = parseInt(raw, 10);
          if (Number.isFinite(parsed) && parsed >= 0) onChange(parsed);
        }}
        onBlur={handleBlur}
        className="nodrag h-6 w-10 border-0 bg-transparent p-0 text-center text-[0.9375rem] text-ws-1 md:text-[0.9375rem]"
      />

      <Button
        variant="ghost"
        size="icon"
        className={stepClass}
        onClick={() => commit(value + 1)}
      >
        <Plus size={14} />
      </Button>
    </div>
  );
}

// ── Одна строка требования (рекурсивна через RowList) ─────────────────────────
function RowEditor({
  row,
  fileTypeItems,
  onChange,
  onDelete,
}: {
  row: FolderRequirementRow;
  fileTypeItems: { value: string; color?: string }[];
  onChange: (next: FolderRequirementRow) => void;
  onDelete: () => void;
}) {
  const types = rowTypes(row);
  const isFolder = types.includes(FOLDER_REQUIREMENT_FOLDER_TYPE);
  // Прошлый набор типов файла — чтобы выключение «папки» вернуло его, а не первый попавшийся.
  const [lastFileTypes, setLastFileTypes] = useState<string[]>(() =>
    isFolder ? [] : types,
  );
  const exposed = row.exposed ?? false;

  return (
    <div className="flex flex-col gap-1 rounded-md border border-foreground/10 bg-ws-control p-1.5">
      {/* Имя поля формы + трейлинг: «на сайт», подсказка, корзина */}
      <div className="flex items-center gap-1">
        <PropertyLabelEditor
          label={row.label || "без имени"}
          canRename
          onSave={(label) => onChange({ ...row, label })}
        />
        <HintTooltip title={exposed ? "Показывается на сайте" : "Показать на сайте"}>
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              "nodrag h-6 w-6 p-0 hover:bg-transparent [&_svg]:size-4",
              exposed
                ? "text-success hover:text-success/80"
                : "text-ws-5 hover:text-ws-3",
            )}
            onClick={() => onChange({ ...row, exposed: !exposed })}
          >
            {exposed ? (
              <SquareCheck size={16} strokeWidth={1.5} />
            ) : (
              <Square size={16} strokeWidth={1.25} />
            )}
          </Button>
        </HintTooltip>
        <RowTooltip
          value={row.tooltip ?? ""}
          onChange={(tooltip) => onChange({ ...row, tooltip })}
        />
        <Button
          variant="ghost"
          size="icon"
          className="nodrag h-6 w-6 p-0 text-ws-4 hover:bg-transparent hover:text-destructive [&_svg]:size-4"
          onClick={onDelete}
        >
          <Trash2 size={16} strokeWidth={1} />
        </Button>
      </div>

      {/* Само условие: что / как сравнивать / сколько */}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          {isFolder ? (
            <span className="px-1 text-[0.9375rem] text-ws-3">папка</span>
          ) : (
            <DDMonly
              items={fileTypeItems}
              value={types}
              multiSelect
              onChange={(v) => {
                const next = (Array.isArray(v) ? v : [v]).filter(Boolean);
                // Пустой список — ошибка формы; последнюю галку снять нельзя.
                if (next.length === 0) return;
                setLastFileTypes(next);
                onChange(withTypes(row, next));
              }}
            />
          )}
        </div>
        <HintTooltip
          title={
            isFolder
              ? "Слот — подпапка. Нажать, чтобы вернуть файл"
              : "Сделать слот подпапкой"
          }
        >
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              "nodrag h-6 w-[26px] rounded border p-0 hover:border-ws-3 [&_svg]:size-[15px]",
              isFolder
                ? "border-ws-3 bg-ws-hover text-ws-1 hover:bg-ws-hover hover:text-ws-1"
                : "border-ws-5 bg-transparent text-ws-4 hover:bg-transparent hover:text-ws-4",
            )}
            onClick={() => {
              if (isFolder) {
                // Ушли с папки на файл — вложенные требования больше не к чему
                // применять, поэтому убираем их, а не прячем: скрытые правила, которые
                // продолжают проверяться, — худший вид сюрприза.
                const fallback =
                  lastFileTypes.length > 0
                    ? lastFileTypes
                    : fileTypeItems[0]
                      ? [fileTypeItems[0].value]
                      : [];
                const next = withTypes(row, fallback);
                delete next.children;
                onChange(next);
              } else {
                onChange(withTypes(row, [FOLDER_REQUIREMENT_FOLDER_TYPE]));
              }
            }}
          >
            <Folder size={15} strokeWidth={1.25} />
          </Button>
        </HintTooltip>
        <OpToggle
          value={row.count === 0 ? ">=" : row.op}
          disabled={row.count === 0}
          onChange={(op) => onChange({ ...row, op })}
        />
        <RowCount
          value={row.count}
          onChange={(count) =>
            onChange({
              ...row,
              count,
              ...(count === 0 ? { op: ">=" as const } : {}),
            })
          }
        />
      </div>

      {/* Подпапка — тот же редактор уровнем ниже */}
      {isFolder && (
        <div className="ml-1 border-l border-foreground/10 pl-2.5">
          <span className="text-xs text-ws-4">внутри каждой такой папки:</span>
          <RowList
            rows={row.children ?? []}
            fileTypeItems={fileTypeItems}
            onChange={(children) => onChange({ ...row, children })}
          />
        </div>
      )}
    </div>
  );
}

// ── Список строк одного уровня + кнопка «+» ──────────────────────────────────
function RowList({
  rows,
  fileTypeItems,
  onChange,
}: {
  rows: FolderRequirementRow[];
  fileTypeItems: { value: string; color?: string }[];
  onChange: (rows: FolderRequirementRow[]) => void;
}) {
  const defaultType = fileTypeItems[0]?.value ?? FOLDER_REQUIREMENT_FOLDER_TYPE;

  return (
    <div className="mt-1 flex flex-col gap-1.5">
      {rows.map((row, i) => (
        <RowEditor
          key={row.id}
          row={row}
          fileTypeItems={fileTypeItems}
          onChange={(next) =>
            onChange(rows.map((r, j) => (j === i ? next : r)))
          }
          onDelete={() => onChange(rows.filter((_, j) => j !== i))}
        />
      ))}

      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          className="nodrag h-[22px] w-[22px] rounded border border-ws-4 p-0 text-ws-3 hover:border-ws-1 hover:bg-transparent hover:text-ws-1 [&_svg]:size-3.5"
          onClick={() => onChange([...rows, makeRow(defaultType)])}
        >
          <Plus size={14} />
        </Button>
        {rows.length === 0 && (
          <span className="text-xs text-ws-5">добавить требование</span>
        )}
      </div>
    </div>
  );
}

interface Props {
  property: FolderRequirementsProperty;
}

function FolderRequirementsPropertyComponent({ property }: Props) {
  const nodeId = useNodeContext();
  const { updateNodeProperty } = useUpdateFlow();
  const fileTypes = typeOfFile_store((s) => s.patternStore);

  // Только типы файлов: «папка» — отдельная кнопка на строке, не пункт списка.
  const fileTypeItems = fileTypes.map((ft) => ({
    value: ft.name,
    color: ft.color ?? undefined,
  }));

  const rows = property.controlProps?.value?.rows ?? [];

  const handleChange = useCallback(
    (nextRows: FolderRequirementRow[]) => {
      updateNodeProperty(nodeId, property.id, { rows: nextRows });
    },
    [nodeId, property.id, updateNodeProperty],
  );

  return (
    <div className="nodrag flex flex-col gap-1 px-3">
      <ModalPropertyHeader property={property} />
      <RowList
        rows={rows}
        fileTypeItems={fileTypeItems}
        onChange={handleChange}
      />
    </div>
  );
}

export default memo(FolderRequirementsPropertyComponent);
