"use client";

import { useImperativeHandle, useRef, type Ref } from "react";
import { MODEL_FILE_ACCEPT, VIEW_ACCEPT } from "@/lib/model-files";

export type FileChoosersHandle = { chooseViews: () => void; chooseModelFile: () => void; chooseReferences: () => void };

type Props = { onChosen: (files: File[]) => void; onReferencesChosen: (files: File[]) => void; ref: Ref<FileChoosersHandle> };

/**
 * The file choosers of the project screen: images of the design and model files (Model), and
 * reference photos (Look). What each chosen file becomes is still decided by the file itself
 * (`planFiles`, `planReferences`).
 */
export function FileChoosers({ onChosen, onReferencesChosen, ref }: Props) {
  const views = useRef<HTMLInputElement>(null);
  const modelFile = useRef<HTMLInputElement>(null);
  const references = useRef<HTMLInputElement>(null);
  useImperativeHandle(
    ref,
    () => ({ chooseViews: () => views.current?.click(), chooseModelFile: () => modelFile.current?.click(), chooseReferences: () => references.current?.click() }),
    [],
  );

  const chooser = (accept: string, multiple: boolean, input: Ref<HTMLInputElement>, onFiles: (files: File[]) => void) => (
    <input
      ref={input}
      type="file"
      accept={accept}
      multiple={multiple}
      hidden
      tabIndex={-1}
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        event.target.value = "";
        if (files.length) onFiles(files);
      }}
    />
  );
  return (
    <>
      {chooser(VIEW_ACCEPT, true, views, onChosen)}
      {chooser(MODEL_FILE_ACCEPT, false, modelFile, onChosen)}
      {chooser(VIEW_ACCEPT, true, references, onReferencesChosen)}
    </>
  );
}
