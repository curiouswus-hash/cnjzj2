import { create } from 'zustand';

type ReviewStore = {
  fileBuffer: ArrayBuffer | null;
  fileName: string;
  setFileBuffer: (fileBuffer: ArrayBuffer | null) => void;
  setFileName: (fileName: string) => void;
};

export const useReviewStore = create<ReviewStore>((set) => ({
  fileBuffer: null,
  fileName: '',
  setFileBuffer: (fileBuffer) => set({ fileBuffer }),
  setFileName: (fileName) => set({ fileName }),
}));
