import { create } from 'zustand';
import type { DocIndex } from '@/lib/types';

type ReviewStore = {
  fileBuffer: ArrayBuffer | null;
  fileName: string;
  pdfScale: number | null;
  docIndex: DocIndex | null;
  setFileBuffer: (fileBuffer: ArrayBuffer | null) => void;
  setFileName: (fileName: string) => void;
  setPdfScale: (pdfScale: number | null) => void;
};

export const useReviewStore = create<ReviewStore>((set) => ({
  fileBuffer: null,
  fileName: '',
  pdfScale: null,
  docIndex: null,
  setFileBuffer: (fileBuffer) => set({ fileBuffer, pdfScale: null, docIndex: null }),
  setFileName: (fileName) => set((state) => state.fileName === fileName ? state : { fileName, docIndex: null }),
  setPdfScale: (pdfScale) => set((state) => state.pdfScale === pdfScale ? state : { pdfScale, docIndex: null }),
}));
