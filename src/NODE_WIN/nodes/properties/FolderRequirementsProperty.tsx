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
import {
  Box,
  Button,
  IconButton,
  Popover,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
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
import { greenColor, greyColor, redColor } from "@/Store/Color/grayColor";
import { MarkdownMiniEditor } from "@/components/markdown/MarkdownMiniEditor";
import DDMonly from "./DDMonly";
import ModalPropertyHeader from "./ModalPropertyHeader";
import PropertyLabelEditor from "./PropertyLabelEditor";
import { TooltipBody } from "./CustomTooltip";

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
    <Tooltip title={title} placement="top" arrow>
      <span>
        <Button
          size="small"
          disableRipple
          className="nodrag"
          disabled={disabled}
          onClick={() => onChange(next)}
          sx={{
            minWidth: 40,
            height: 24,
            px: 0,
            fontSize: 15,
            fontFamily: "monospace",
            lineHeight: 1,
            color: greyColor(85),
            border: `1px solid ${greyColor(35)}`,
            borderRadius: "4px",
            "&:hover": {
              borderColor: greyColor(70),
              backgroundColor: greyColor(20),
            },
            "&.Mui-disabled": {
              color: greyColor(50),
              borderColor: greyColor(25),
            },
          }}
        >
          {value}
        </Button>
      </span>
    </Tooltip>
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
    <>
      <Tooltip
        title={value ? "Подсказка" : "Добавить подсказку"}
        placement="top"
        arrow
      >
        <IconButton
          disableRipple
          size="small"
          className="nodrag"
          onClick={open}
          sx={{
            width: 24,
            padding: 0,
            color: value ? greyColor(50) : greyColor(28),
            "&:hover": { color: greyColor(70) },
          }}
        >
          <CircleQuestionMark size={16} strokeWidth={1} />
        </IconButton>
      </Tooltip>

      <Popover
        open={Boolean(anchorEl)}
        anchorEl={anchorEl}
        onClose={close}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: {
            className: "nodrag",
            sx: { p: 1.5, width: 420, bgcolor: greyColor(12) },
          },
        }}
      >
        {editing ? (
          <Stack gap={1}>
            <Typography
              variant="caption"
              sx={{ color: greyColor(60), fontFamily: "monospace" }}
            >
              // подсказка для того, кто заполняет папку (Markdown)
            </Typography>
            <MarkdownMiniEditor
              autoFocus
              value={draft}
              onChange={setDraft}
              minRows={4}
              maxRows={12}
              onSubmit={save}
              onCancel={close}
            />
            <Stack direction="row" alignItems="center" gap={1}>
              <Button
                size="small"
                variant="contained"
                onClick={save}
                sx={{ textTransform: "none" }}
              >
                Сохранить
              </Button>
              <Button
                size="small"
                onClick={close}
                sx={{ textTransform: "none", color: greyColor(60) }}
              >
                Отмена
              </Button>
            </Stack>
          </Stack>
        ) : (
          <Stack gap={1}>
            <Box
              sx={{
                color: greyColor(70),
                fontSize: 13,
                lineHeight: 1.6,
                maxHeight: 320,
                overflowY: "auto",
              }}
            >
              <TooltipBody tooltip={value} />
            </Box>
            <Button
              size="small"
              onClick={() => setEditing(true)}
              sx={{ textTransform: "none", color: greyColor(60) }}
            >
              править
            </Button>
          </Stack>
        )}
      </Popover>
    </>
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

  const stepSx = {
    width: 22,
    height: 22,
    padding: 0,
    borderRadius: "4px",
    color: greyColor(70),
    "&:hover": { color: "#fff", backgroundColor: greyColor(25) },
    "&.Mui-disabled": { color: greyColor(30) },
  };

  return (
    <Stack direction="row" alignItems="center" gap={0.25}>
      {/* На нуле минус гаснет: нижняя граница — часть смысла поля, а не проверка. */}
      <IconButton
        size="small"
        className="nodrag"
        disabled={value <= 0}
        onClick={() => commit(value - 1)}
        sx={stepSx}
      >
        <Minus size={14} />
      </IconButton>

      <TextField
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
        variant="standard"
        size="small"
        className="nodrag"
        // Выравнивание задаётся САМОМУ `<input>`, а не обёртке: `slotProps.input.style`
        // попадает на корень MUI-инпута, и `textAlign` оттуда до текста не доходит —
        // число оставалось прижатым влево.
        sx={{
          width: 40,
          "& input": { fontSize: 15, textAlign: "center", padding: 0 },
        }}
        slotProps={{ input: { disableUnderline: true } }}
      />

      <IconButton
        size="small"
        className="nodrag"
        onClick={() => commit(value + 1)}
        sx={stepSx}
      >
        <Plus size={14} />
      </IconButton>
    </Stack>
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
    <Stack
      gap={0.5}
      sx={{
        border: `1px solid ${greyColor(22)}`,
        borderRadius: "6px",
        p: 0.75,
        backgroundColor: greyColor(12),
      }}
    >
      {/* Имя поля формы + трейлинг: «на сайт», подсказка, корзина */}
      <Stack direction="row" alignItems="center" gap={0.5}>
        <PropertyLabelEditor
          label={row.label || "без имени"}
          canRename
          onSave={(label) => onChange({ ...row, label })}
        />
        <Tooltip
          title={exposed ? "Показывается на сайте" : "Показать на сайте"}
          placement="top"
          arrow
        >
          <IconButton
            disableRipple
            size="small"
            className="nodrag"
            onClick={() => onChange({ ...row, exposed: !exposed })}
            sx={{
              width: 24,
              padding: 0,
              color: exposed ? greenColor(55) : greyColor(40),
              "&:hover": { color: exposed ? greenColor(65) : greyColor(70) },
            }}
          >
            {exposed ? (
              <SquareCheck size={16} strokeWidth={1.5} />
            ) : (
              <Square size={16} strokeWidth={1.25} />
            )}
          </IconButton>
        </Tooltip>
        <RowTooltip
          value={row.tooltip ?? ""}
          onChange={(tooltip) => onChange({ ...row, tooltip })}
        />
        <IconButton
          disableRipple
          size="small"
          className="nodrag"
          onClick={onDelete}
          sx={{
            width: 24,
            padding: 0,
            color: greyColor(50),
            "&:hover": { color: redColor(50, 70) },
          }}
        >
          <Trash2 size={16} strokeWidth={1} />
        </IconButton>
      </Stack>

      {/* Само условие: что / как сравнивать / сколько */}
      <Stack direction="row" alignItems="center" gap={1}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {isFolder ? (
            <Typography sx={{ fontSize: 15, color: greyColor(70), px: 0.5 }}>
              папка
            </Typography>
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
        </Box>
        <Tooltip
          title={
            isFolder
              ? "Слот — подпапка. Нажать, чтобы вернуть файл"
              : "Сделать слот подпапкой"
          }
          placement="top"
          arrow
        >
          <IconButton
            disableRipple
            size="small"
            className="nodrag"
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
            sx={{
              width: 26,
              height: 24,
              padding: 0,
              borderRadius: "4px",
              border: `1px solid ${isFolder ? greyColor(70) : greyColor(35)}`,
              color: isFolder ? "#fff" : greyColor(55),
              backgroundColor: isFolder ? greyColor(25) : "transparent",
              "&:hover": { borderColor: greyColor(70) },
            }}
          >
            <Folder size={15} strokeWidth={1.25} />
          </IconButton>
        </Tooltip>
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
      </Stack>

      {/* Подпапка — тот же редактор уровнем ниже */}
      {isFolder && (
        <Box
          sx={{ pl: 1.25, ml: 0.5, borderLeft: `1px solid ${greyColor(25)}` }}
        >
          <Typography variant="caption" sx={{ color: greyColor(45) }}>
            внутри каждой такой папки:
          </Typography>
          <RowList
            rows={row.children ?? []}
            fileTypeItems={fileTypeItems}
            onChange={(children) => onChange({ ...row, children })}
          />
        </Box>
      )}
    </Stack>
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
    <Stack gap={0.75} mt={0.5}>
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

      <Stack direction="row" alignItems="center" gap={1}>
        <IconButton
          size="small"
          className="nodrag"
          onClick={() => onChange([...rows, makeRow(defaultType)])}
          sx={{
            width: 22,
            height: 22,
            border: `1px solid ${greyColor(50)}`,
            borderRadius: "4px",
            padding: 0,
            color: greyColor(70),
            "&:hover": { borderColor: "#fff", color: "#fff" },
          }}
        >
          <Plus size={14} />
        </IconButton>
        {rows.length === 0 && (
          <Typography variant="caption" sx={{ color: greyColor(40) }}>
            добавить требование
          </Typography>
        )}
      </Stack>
    </Stack>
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
    <Stack direction="column" px="12px" className="nodrag" gap={0.5}>
      <ModalPropertyHeader property={property} />
      <RowList
        rows={rows}
        fileTypeItems={fileTypeItems}
        onChange={handleChange}
      />
    </Stack>
  );
}

export default memo(FolderRequirementsPropertyComponent);
