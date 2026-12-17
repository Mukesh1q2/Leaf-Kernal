import { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { Image } from "@tiptap/extension-image";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  Heading2,
  Heading3,
  Quote,
  Undo,
  Redo,
  Code,
  Minus,
  ImageIcon,
  TableIcon,
  Upload,
  Loader2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

interface RichTextEditorProps {
  content: string;
  onChange: (html: string) => void;
  placeholder?: string;
  className?: string;
  imageBucket?: string;
  imageFolder?: string;
}

const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

function validateInlineImageUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed.toString();
  } catch {
    return null;
  }
  return null;
}

const MenuButton = ({ onClick, active, children, title }: { onClick: () => void; active?: boolean; children: React.ReactNode; title: string }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    className={cn(
      "p-1.5 rounded hover:bg-muted transition-colors",
      active && "bg-muted text-primary font-bold"
    )}
  >
    {children}
  </button>
);

const RichTextEditor = ({
  content,
  onChange,
  placeholder = "Start writing...",
  className,
  imageBucket = "product-images",
  imageFolder = "uploads",
}: RichTextEditorProps) => {
  const [imagePanelOpen, setImagePanelOpen] = useState(false);
  const [imageUrl, setImageUrl] = useState("");
  const [imageAlt, setImageAlt] = useState("");
  const [imageError, setImageError] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const editor = useEditor({
    extensions: [
      StarterKit as any,
      Placeholder.configure({ placeholder }),
      Image.configure({ inline: false, allowBase64: true }),
      Table.configure({ resizable: true }),
      TableRow,
      TableCell,
      TableHeader,
    ],
    content,
    onUpdate: ({ editor }) => {
      onChange(editor.getHTML());
    },
  });

  useEffect(() => {
    if (!editor) return;
    const targetContent = content || "";
    if (editor.getHTML() !== targetContent && !editor.isFocused) {
      editor.commands.setContent(targetContent, { emitUpdate: false });
    }
  }, [editor, content]);

  if (!editor) return null;

  const cmd = () => (editor.chain().focus() as any);

  const handleFileUpload = async (file: File) => {
    setImageError(null);
    if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      const msg = "Only JPG, PNG, WebP, or AVIF images are allowed.";
      setImageError(msg);
      toast.error(msg);
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      const msg = "Image must be 5 MB or smaller.";
      setImageError(msg);
      toast.error(msg);
      return;
    }

    setUploadingImage(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      if (!sess.session) {
        throw new Error("Please sign in as staff to upload inline images.");
      }

      const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
      const path = `${imageFolder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

      const { error } = await supabase.storage.from(imageBucket).upload(path, file, {
        upsert: false,
        contentType: file.type,
        cacheControl: "3600",
      });

      if (error) {
        throw error;
      }

      const { data: pub } = supabase.storage.from(imageBucket).getPublicUrl(path);
      setImageUrl(pub.publicUrl);
      toast.success("Image uploaded — add alt text and insert.");
    } catch (err: any) {
      const msg = err?.message || "Failed to upload inline image.";
      setImageError(msg);
      toast.error(msg);
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const insertImageFromPanel = () => {
    setImageError(null);
    const safeSrc = validateInlineImageUrl(imageUrl);
    if (!safeSrc) {
      setImageError("Please upload an image or enter a valid https:// or / URL.");
      return;
    }
    cmd().setImage({ src: safeSrc, alt: imageAlt.trim() || "" }).run();
    setImageUrl("");
    setImageAlt("");
    setImagePanelOpen(false);
  };

  const addTable = () => {
    cmd().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  };

  return (
    <div className={cn("border border-border rounded-lg overflow-hidden bg-background", className)}>
      <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-border bg-muted/50">
        <MenuButton onClick={() => cmd().toggleBold().run()} active={editor.isActive("bold")} title="Bold">
          <Bold className="h-4 w-4" />
        </MenuButton>
        <MenuButton onClick={() => cmd().toggleItalic().run()} active={editor.isActive("italic")} title="Italic">
          <Italic className="h-4 w-4" />
        </MenuButton>
        <div className="w-px h-5 bg-border mx-1" />
        <MenuButton onClick={() => cmd().toggleHeading({ level: 2 }).run()} active={editor.isActive("heading", { level: 2 })} title="Heading 2">
          <Heading2 className="h-4 w-4" />
        </MenuButton>
        <MenuButton onClick={() => cmd().toggleHeading({ level: 3 }).run()} active={editor.isActive("heading", { level: 3 })} title="Heading 3">
          <Heading3 className="h-4 w-4" />
        </MenuButton>
        <div className="w-px h-5 bg-border mx-1" />
        <MenuButton onClick={() => cmd().toggleBulletList().run()} active={editor.isActive("bulletList")} title="Bullet List">
          <List className="h-4 w-4" />
        </MenuButton>
        <MenuButton onClick={() => cmd().toggleOrderedList().run()} active={editor.isActive("orderedList")} title="Ordered List">
          <ListOrdered className="h-4 w-4" />
        </MenuButton>
        <MenuButton onClick={() => cmd().toggleBlockquote().run()} active={editor.isActive("blockquote")} title="Quote">
          <Quote className="h-4 w-4" />
        </MenuButton>
        <MenuButton onClick={() => cmd().toggleCodeBlock().run()} active={editor.isActive("codeBlock")} title="Code Block">
          <Code className="h-4 w-4" />
        </MenuButton>
        <MenuButton onClick={() => cmd().setHorizontalRule().run()} title="Horizontal Rule">
          <Minus className="h-4 w-4" />
        </MenuButton>
        <div className="w-px h-5 bg-border mx-1" />
        <MenuButton
          onClick={() => {
            setImageError(null);
            setImagePanelOpen((prev) => !prev);
          }}
          active={imagePanelOpen}
          title="Insert or Upload Image"
        >
          <ImageIcon className="h-4 w-4" />
        </MenuButton>
        <MenuButton onClick={addTable} active={editor.isActive("table")} title="Insert Table">
          <TableIcon className="h-4 w-4" />
        </MenuButton>
        <div className="w-px h-5 bg-border mx-1" />
        <MenuButton onClick={() => cmd().undo().run()} title="Undo">
          <Undo className="h-4 w-4" />
        </MenuButton>
        <MenuButton onClick={() => cmd().redo().run()} title="Redo">
          <Redo className="h-4 w-4" />
        </MenuButton>
      </div>

      {imagePanelOpen && (
        <div className="p-3 border-b border-border bg-muted/30 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-foreground">Insert Inline Image</span>
            <button
              type="button"
              onClick={() => setImagePanelOpen(false)}
              className="text-muted-foreground hover:text-foreground"
              aria-label="Close image uploader"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_IMAGE_TYPES.join(",")}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileUpload(f);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              disabled={uploadingImage}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploadingImage ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Uploading...
                </>
              ) : (
                <>
                  <Upload className="h-3.5 w-3.5 mr-1.5" /> Upload Image
                </>
              )}
            </Button>
            <Input
              value={imageUrl}
              onChange={(e) => {
                setImageUrl(e.target.value);
                setImageError(null);
              }}
              placeholder="Or paste https:// image URL..."
              className="h-8 text-xs flex-1 min-w-[180px]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="rte-image-alt" className="text-[11px] text-muted-foreground shrink-0">
              Alt text:
            </Label>
            <Input
              id="rte-image-alt"
              value={imageAlt}
              onChange={(e) => setImageAlt(e.target.value)}
              placeholder="Describe the image for screen readers"
              className="h-8 text-xs flex-1"
            />
            <Button type="button" size="sm" className="h-8 text-xs" onClick={insertImageFromPanel} disabled={uploadingImage}>
              Insert Image
            </Button>
          </div>
          {imageError && <p className="text-destructive text-[11px] font-medium">{imageError}</p>}
          <p className="text-[10px] text-muted-foreground">JPG, PNG, WebP, or AVIF up to 5 MB.</p>
        </div>
      )}

      <EditorContent
        editor={editor}
        className="prose prose-sm max-w-none p-4 min-h-[200px] focus-within:outline-none [&_.ProseMirror]:outline-none [&_.ProseMirror]:min-h-[180px] [&_.ProseMirror_p.is-editor-empty:first-child::before]:text-muted-foreground [&_.ProseMirror_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)] [&_.ProseMirror_p.is-editor-empty:first-child::before]:float-left [&_.ProseMirror_p.is-editor-empty:first-child::before]:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child::before]:h-0 [&_.ProseMirror_table]:border-collapse [&_.ProseMirror_td]:border [&_.ProseMirror_td]:border-border [&_.ProseMirror_td]:p-2 [&_.ProseMirror_th]:border [&_.ProseMirror_th]:border-border [&_.ProseMirror_th]:p-2 [&_.ProseMirror_th]:bg-muted [&_.ProseMirror_img]:max-w-full [&_.ProseMirror_img]:rounded-md"
      />
    </div>
  );
};

export default RichTextEditor;
