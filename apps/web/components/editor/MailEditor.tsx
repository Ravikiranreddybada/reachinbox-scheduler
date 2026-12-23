'use client';
import { Image } from '@tiptap/extension-image';
import { Placeholder } from '@tiptap/extension-placeholder';
import { type Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import {
  Bold,
  Braces,
  Code2,
  FileText,
  Heading,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Redo2,
  Smile,
  Underline,
  Undo2,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { VARIABLES } from '@/lib/content';
import type { List as Items, Template } from '@/lib/models';
import { useApi } from '@/lib/query';
import { Menu, Popover } from '../ui/overlay';
import { Button, IconButton, Input, Switch } from '../ui/primitives';

const EMOJI = '🙂 👋 🙏 👍 🎉 🚀 💡 ✅ 📅 📎 📞 ⭐'.split(' ');
const WEB_URL = /^https?:\/\/\S+$/i;

/** Asks for one web address, for a link or a picture. */
function UrlTool({
  label,
  icon,
  onSubmit,
  disabled,
}: {
  label: string;
  icon: ReactNode;
  onSubmit: (url: string) => void;
  disabled?: boolean;
}) {
  const [url, setUrl] = useState('');
  return (
    <Popover
      align="center"
      className="w-72"
      trigger={
        <IconButton label={label} className="size-8" disabled={disabled}>
          {icon}
        </IconButton>
      }
    >
      {(close) => (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!WEB_URL.test(url)) return;
            onSubmit(url);
            setUrl('');
            close();
          }}
        >
          <Input
            aria-label={`${label} address`}
            className="h-9"
            placeholder="https://"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <Button type="submit" disabled={!WEB_URL.test(url)}>
            Add
          </Button>
        </form>
      )}
    </Popover>
  );
}

function Toolbar({
  editor,
  code,
  onCode,
  onTemplate,
  variables,
  children,
}: {
  editor: Editor;
  code: boolean;
  onCode: (value: boolean) => void;
  onTemplate?: (template: Template) => void;
  variables: boolean;
  children?: ReactNode;
}) {
  const templates = useApi<Items<Template>>(onTemplate ? '/templates' : null).data?.items ?? [];
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      underline: current.isActive('underline'),
      bullet: current.isActive('bulletList'),
      ordered: current.isActive('orderedList'),
      quote: current.isActive('blockquote'),
      heading: current.isActive('heading'),
    }),
  });
  const tools: Array<[string, ReactNode, () => void, boolean?]> = [
    [
      'Bold',
      <Bold key="b" size={15} />,
      () => editor.chain().focus().toggleBold().run(),
      active.bold,
    ],
    [
      'Italic',
      <Italic key="i" size={15} />,
      () => editor.chain().focus().toggleItalic().run(),
      active.italic,
    ],
    [
      'Underline',
      <Underline key="u" size={15} />,
      () => editor.chain().focus().toggleUnderline().run(),
      active.underline,
    ],
    [
      'Heading',
      <Heading key="h" size={15} />,
      () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
      active.heading,
    ],
    [
      'Bullet list',
      <List key="l" size={15} />,
      () => editor.chain().focus().toggleBulletList().run(),
      active.bullet,
    ],
    [
      'Numbered list',
      <ListOrdered key="n" size={15} />,
      () => editor.chain().focus().toggleOrderedList().run(),
      active.ordered,
    ],
    [
      'Quote',
      <Quote key="q" size={15} />,
      () => editor.chain().focus().toggleBlockquote().run(),
      active.quote,
    ],
    ['Undo', <Undo2 key="z" size={15} />, () => editor.chain().focus().undo().run()],
    ['Redo', <Redo2 key="y" size={15} />, () => editor.chain().focus().redo().run()],
  ];
  return (
    <div className="flex flex-wrap items-center gap-0.5 border-t border-line/60 px-2 py-1.5">
      {children}
      {variables && (
        <Menu
          align="start"
          trigger={
            <IconButton label="Insert variable" className="size-8" disabled={code}>
              <Braces size={15} />
            </IconButton>
          }
          items={VARIABLES.map((item) => ({
            label: item.label,
            onSelect: () => editor.chain().focus().insertContent(`{{${item.name}}}`).run(),
          }))}
        />
      )}
      {onTemplate && (
        <Menu
          align="start"
          trigger={
            <IconButton
              label="Use a saved template"
              className="size-8"
              disabled={!templates.length}
            >
              <FileText size={15} />
            </IconButton>
          }
          items={templates.map((item) => ({ label: item.name, onSelect: () => onTemplate(item) }))}
        />
      )}
      {tools.map(([label, icon, run, on]) => (
        <IconButton
          key={label}
          label={label}
          active={on}
          aria-pressed={on}
          className="size-8"
          disabled={code}
          onClick={run}
        >
          {icon}
        </IconButton>
      ))}
      <UrlTool
        label="Link"
        icon={<Link2 size={15} />}
        disabled={code}
        onSubmit={(href) => {
          const chain = editor.chain().focus();
          if (editor.state.selection.empty) {
            chain
              .insertContent({
                type: 'text',
                text: href,
                marks: [{ type: 'link', attrs: { href } }],
              })
              .run();
          } else chain.setLink({ href }).run();
        }}
      />
      <UrlTool
        label="Picture"
        icon={<ImagePlus size={15} />}
        disabled={code}
        onSubmit={(src) => editor.chain().focus().setImage({ src }).run()}
      />
      <Popover
        align="center"
        className="grid grid-cols-6 gap-1 p-2"
        trigger={
          <IconButton label="Emoji" className="size-8" disabled={code}>
            <Smile size={15} />
          </IconButton>
        }
      >
        {EMOJI.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className="rounded p-1 text-lg hover:bg-neutral-200"
            onClick={() => editor.chain().focus().insertContent(emoji).run()}
          >
            {emoji}
          </button>
        ))}
      </Popover>
      <span className="ml-auto flex items-center gap-2 px-1 text-xs text-neutral-600">
        <Code2 size={14} aria-hidden />
        <span className="hidden sm:inline">Show Code View</span>
        <Switch label="Show code view" checked={code} onChange={onCode} />
      </span>
    </div>
  );
}

export function MailEditor({
  value,
  onChange,
  placeholder = 'Write your email. Use the { } button to add a variable.',
  editable = true,
  variables = true,
  autoFocus = false,
  onTemplate,
  toolbarStart,
  corner,
  className,
}: {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  editable?: boolean;
  /** False where the text is not filled in per lead, for example a reply. */
  variables?: boolean;
  autoFocus?: boolean;
  onTemplate?: (template: Template) => void;
  toolbarStart?: ReactNode;
  corner?: ReactNode;
  className?: string;
}) {
  const [code, setCode] = useState(false);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false }, heading: { levels: [1, 2] } }),
      Image,
      Placeholder.configure({ placeholder }),
    ],
    content: value,
    editable,
    autofocus: autoFocus ? 'start' : false,
    immediatelyRender: false,
    editorProps: {
      attributes: { class: 'prose-mail tiptap', role: 'textbox', 'aria-label': 'Email body' },
    },
    onUpdate: ({ editor: current }) => onChange(current.isEmpty ? '' : current.getHTML()),
  });
  // Text from outside, for example a template or another step, replaces the content.
  useEffect(() => {
    if (!editor) return;
    const current = editor.isEmpty ? '' : editor.getHTML();
    if (value !== current) editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);
  useEffect(() => {
    editor?.setEditable(editable, false);
  }, [editor, editable]);

  return (
    <div className={cn('relative flex min-h-72 flex-col rounded-xl bg-panel', className)}>
      {corner && <div className="absolute top-3 right-3 z-10">{corner}</div>}
      {code ? (
        <textarea
          aria-label="HTML code"
          className="min-h-40 flex-1 resize-none bg-transparent p-4 font-mono text-xs outline-none"
          value={value}
          readOnly={!editable}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <div
          className="min-h-40 flex-1 cursor-text overflow-y-auto p-4"
          onClick={(event) => event.target === event.currentTarget && editor?.commands.focus('end')}
        >
          <EditorContent editor={editor} />
        </div>
      )}
      {editor && editable && (
        <Toolbar
          editor={editor}
          code={code}
          onCode={setCode}
          onTemplate={onTemplate}
          variables={variables}
        >
          {toolbarStart}
        </Toolbar>
      )}
    </div>
  );
}
