"use client";

import { useImperativeHandle, useRef, type Ref } from "react";
import { MODEL_FILE_ACCEPT, VIEW_ACCEPT } from "@/lib/model-files";

export type FileChoosersHandle = { chooseViews: () => void; chooseModelFile: () => void };

/**
 * The two file choosers of the Model phase, one offering images of the design and one model
 * files. What each chosen file becomes is still decided by the file itself (`planFiles`).
 */
export function FileChoosers({ onChosen, ref }: { onChosen: (files: File[]) => void; ref: Ref<FileChoosersHandle> }) {
  const views = useRef<HTMLInputElement>(null);
  const modelFile = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({ chooseViews: () => views.current?.click(), chooseModelFile: () => modelFile.current?.click() }), []);

  const chooser = (accept: string, multiple: boolean, input: Ref<HTMLInputElement>) => (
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
        if (files.length) onChosen(files);
      }}
    />
  );
  return (
    <>
      {chooser(VIEW_ACCEPT, true, views)}
      {chooser(MODEL_FILE_ACCEPT, false, modelFile)}
    </>
  );
}
