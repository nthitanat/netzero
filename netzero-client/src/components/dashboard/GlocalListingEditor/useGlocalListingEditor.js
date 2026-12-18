import { useCallback, useEffect, useRef, useState } from "react";
import { productsService } from "../../../api/products";
import { toListingForm, toListingPayload } from "./glocalListingForm";

/**
 * Loads and saves one product's Glocal listing (P5).
 *
 * @param {number} productId a saved product
 * @param {{ isAdmin?: boolean }} [options] only an admin's save sends `isPinned`
 * @returns {{ form, setField: (field, value) => void, status: 'loading' | 'ready' | 'failed', error: string | null,
 *   saving: boolean, saved: boolean, save: () => Promise<boolean> }}
 * A load for a product that is no longer shown is ignored. save() refuses to start while a save is
 * pending, shows the validation or server message on failure, and resolves true on success.
 */
const useGlocalListingEditor = (productId, { isAdmin = false } = {}) => {
  const [form, setForm] = useState(() => toListingForm(null));
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const shown = useRef(productId);
  const savingRef = useRef(false);
  shown.current = productId;

  useEffect(() => {
    const id = productId;
    setStatus("loading");
    setError(null);
    setSaved(false);
    setForm(toListingForm(null));
    productsService.getGlocalListing(id)
      .then((listing) => {
        if (shown.current !== id) return;
        setForm(toListingForm(listing));
        setStatus("ready");
      })
      .catch((failure) => {
        if (shown.current !== id) return;
        setStatus("failed");
        setError(failure.message || "ไม่สามารถโหลดข้อมูล Glocal ได้");
      });
  }, [productId]);

  const setField = useCallback((field, value) => {
    setSaved(false);
    setForm((previous) => ({ ...previous, [field]: value }));
  }, []);

  const save = useCallback(async () => {
    if (savingRef.current) return false;
    const id = productId;
    const payload = toListingPayload(form, { isAdmin });
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const listing = await productsService.saveGlocalListing(id, payload);
      if (shown.current === id) {
        setForm(toListingForm(listing));
        setSaved(true);
      }
      return true;
    } catch (failure) {
      if (shown.current === id) setError(failure.message || "ไม่สามารถบันทึกข้อมูล Glocal ได้");
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [form, isAdmin, productId]);

  return { form, setField, status, error, saving, saved, save };
};

export default useGlocalListingEditor;
