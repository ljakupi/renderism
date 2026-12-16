// Why a SketchUp file cannot be read: the technical message says what was found, the reason says in
// plain words what is wrong and what to do.
import { FailureWithReason } from "@renderism/core";

export const notSketchUp = () =>
  new FailureWithReason(
    "the file does not start as a SketchUp file does",
    "This is not a SketchUp file, whatever its name says. Add the file as SketchUp saved it.",
  );

export const olderFormat = (version: string) =>
  new FailureWithReason(
    `the file has version ${version}; only the format since version 21 (SketchUp 2021) can be read`,
    "This file was saved in the format of SketchUp 2020 or earlier, which cannot be read here. Open it in SketchUp, save a copy as version 2021 or later, and add the copy.",
  );

export const damaged = (what: string, cause?: unknown) =>
  new FailureWithReason(
    `the SketchUp file is damaged: ${what}`,
    "This SketchUp file is damaged or incomplete, so its materials could not be read. Save it again in SketchUp and add the new file.",
    { cause },
  );

export const unsafeName = (what: string) =>
  new FailureWithReason(
    `the SketchUp file has an entry that leads out of its folder: ${what}`,
    "This SketchUp file has contents that would be saved outside the project, so it was not opened. Save it again in SketchUp and add the new file.",
  );

export const tooLarge = (what: string) =>
  new FailureWithReason(
    `the SketchUp file is over a limit: ${what}`,
    "This SketchUp file holds more than can be opened here. Remove what the model does not use (in SketchUp: Model Info, Statistics, Purge Unused), save it and add it again.",
  );
