import React, { useEffect } from "react";
import styles from "./ProductModal.module.scss";
import useProductModal from "./useProductModal";
import ProductModalHandler from "./ProductModalHandler";
import { GoogleIcon } from "../../common";
import ProductSurveyForm from "../ProductSurveyForm/ProductSurveyForm";
import ProductSurveyResult from "../ProductSurveyResult/ProductSurveyResult";
import CommunitySelect from "../CommunitySelect/CommunitySelect";
import GlocalListingEditor from "../GlocalListingEditor/GlocalListingEditor";
import { useAuth } from "../../../contexts/AuthContext";
import { canEditGlocalListing } from "../../../utils/communityAccess";
import { PRODUCT_CATEGORIES } from "../../../utils/productCategories";

export default function ProductModal({
    isOpen = false,
    mode = "create", // "create" or "edit"
    product = null,
    onClose,
    onSave,
    isLoading = false,
    showSurveyForm = false,
    showSurveyResult = false,
    surveyResult = null,
    pendingProductId = null,
    onSurveyComplete,
    onSurveyResultConfirm,
    onCloseSurveyForm,
    onCloseSurveyResult,
    onRetakeSurvey,
    className = ""
}) {
    const { 
        stateProductModal, 
        setProductModal, 
        setFormField,
        setThumbnail,
        setCover,
        addAdditionalImages,
        removeAdditionalImage,
        clearThumbnail,
        clearCover,
        setError,
        clearError
    } = useProductModal(product, mode);
    
    const hookFunctions = {
        setFormField,
        setThumbnail,
        setCover,
        addAdditionalImages,
        removeAdditionalImage,
        clearThumbnail,
        clearCover,
        setError,
        clearError
    };
    
    const handlers = ProductModalHandler(stateProductModal, hookFunctions, onSave, onClose);
    const { user, memberships } = useAuth();
    // Works on the saved product: its saved community decides who may edit the listing (P5).
    const showGlocalListing = mode === "edit" && Boolean(product?.id) && canEditGlocalListing(user, memberships, product);

    // Lock body scroll when modal is open
    useEffect(() => {
        if (isOpen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = 'unset';
        }
        
        return () => {
            document.body.style.overflow = 'unset';
        };
    }, [isOpen]);

    // Debug logging for survey states
    useEffect(() => {
        console.log('🔍 ProductModal State:', {
            isOpen,
            showSurveyForm,
            showSurveyResult,
            hasSurveyResult: !!surveyResult,
            pendingProductId
        });
    }, [isOpen, showSurveyForm, showSurveyResult, surveyResult, pendingProductId]);

    if (!isOpen) return null;

    // If survey form should be shown, render it instead of the product form
    if (showSurveyForm) {
        return (
            <div className={styles.ModalOverlay}>
                <div className={`${styles.Container} ${className}`}>
                    <ProductSurveyForm
                        productId={pendingProductId}
                        communityId={product?.community_id ?? null}
                        onComplete={onSurveyComplete}
                        onCancel={onCloseSurveyForm}
                    />
                </div>
            </div>
        );
    }

    // If survey result should be shown, render it instead of the product form
    if (showSurveyResult) {
        return (
            <div className={styles.ModalOverlay}>
                <div className={`${styles.Container} ${className}`}>
                    <ProductSurveyResult
                        resultData={surveyResult}
                        onRetakeSurvey={onRetakeSurvey}
                        onConfirm={onSurveyResultConfirm}
                        onClose={onCloseSurveyResult}
                    />
                </div>
            </div>
        );
    }

    return (
        <div className={styles.ModalOverlay}>
            <div className={`${styles.Container} ${className}`}>
                <div className={styles.Header}>
                    <h2 className={styles.Title}>
                        <GoogleIcon 
                            iconType={mode === "create" ? "add" : "edit"} 
                            size="medium" 
                        />
                        {mode === "create" ? "เพิ่มสินค้าใหม่" : "แก้ไขสินค้า"}
                    </h2>
                    <button 
                        className={styles.CloseButton}
                        onClick={onClose}
                        disabled={isLoading}
                    >
                        <GoogleIcon iconType="close" size="small" />
                    </button>
                </div>

                {/* The product form and the Glocal editor scroll together, so neither squeezes the other. */}
                <div className={styles.Body}>
                    <form className={styles.Form} onSubmit={handlers.handleSubmit}>
                        <div className={styles.FormGrid}>
                            {/* Title Field */}
                            <div className={styles.FormGroup}>
                                <label className={styles.Label}>
                                    ชื่อสินค้า <span className={styles.Required}>*</span>
                                </label>
                                <input
                                    type="text"
                                    className={styles.Input}
                                    value={stateProductModal.formData.title}
                                    onChange={(e) => handlers.handleInputChange("title", e.target.value)}
                                    placeholder="ใส่ชื่อสินค้า"
                                    disabled={isLoading}
                                    required
                                />
                            </div>

                            {/* Category Field */}
                            <div className={styles.FormGroup}>
                                <label className={styles.Label}>
                                    หมวดหมู่ <span className={styles.Required}>*</span>
                                </label>
                                <select
                                    className={styles.Select}
                                    value={stateProductModal.formData.category}
                                    onChange={(e) => handlers.handleInputChange("category", e.target.value)}
                                    disabled={isLoading}
                                    required
                                >
                                    <option value="">เลือกหมวดหมู่</option>
                                    {PRODUCT_CATEGORIES.map((category) => (
                                        <option key={category.value} value={category.value}>{category.label}</option>
                                    ))}
                                </select>
                            </div>

                            {/* Community Field */}
                            <div className={styles.FormGroup}>
                                <label className={styles.Label} htmlFor="product-community">
                                    ชุมชน
                                </label>
                                <CommunitySelect
                                    id="product-community"
                                    purpose="product"
                                    className={styles.Select}
                                    value={stateProductModal.formData.community_id}
                                    onChange={(value) => handlers.handleInputChange("community_id", value)}
                                    current={product?.community ?? null}
                                    allowNone
                                    disabled={isLoading}
                                />
                                {mode === "edit" && product &&
                                    stateProductModal.formData.community_id !== (product.community_id != null ? String(product.community_id) : "") && (
                                    <p className={styles.CommunityWarning} role="status">
                                        การเปลี่ยนชุมชนจะยกเลิกการเผยแพร่สินค้านี้บน Glocal จนกว่าหัวหน้าชุมชนหรือผู้ดูแลระบบจะเผยแพร่อีกครั้ง
                                    </p>
                                )}
                            </div>

                            {/* Type Field */}
                            <div className={styles.FormGroup}>
                                <label className={styles.Label}>
                                    ประเภทการขาย <span className={styles.Required}>*</span>
                                </label>
                                <select
                                    className={styles.Select}
                                    value={stateProductModal.formData.type}
                                    onChange={(e) => handlers.handleInputChange("type", e.target.value)}
                                    disabled={isLoading}
                                    required
                                >
                                    <option value="">เลือกประเภท</option>
                                    <option value="market">ขายในตลาด</option>
                                    <option value="willing">ยินดีให้</option>
                                    <option value="barter">แลกเปลี่ยน</option>
                                </select>
                            </div>

                            {/* Price Field */}
                            <div className={styles.FormGroup}>
                                <label className={styles.Label}>
                                    ราคา <span className={styles.Required}>*</span>
                                </label>
                                <div className={styles.PriceInputContainer}>
                                    <input
                                        type="number"
                                        className={styles.Input}
                                        value={stateProductModal.formData.price}
                                        onChange={(e) => handlers.handleInputChange("price", e.target.value)}
                                        placeholder="0"
                                        min="0"
                                        step="0.01"
                                        disabled={isLoading || stateProductModal.formData.type === "willing" || stateProductModal.formData.price_on_request}
                                        required={stateProductModal.formData.type !== "willing" && !stateProductModal.formData.price_on_request}
                                    />
                                    <span className={styles.PriceUnit}>บาท</span>
                                </div>
                                {/* A free ("willing") product is never price on request */}
                                {stateProductModal.formData.type !== "willing" && (
                                    <label className={styles.CheckboxLabel}>
                                        <input
                                            type="checkbox"
                                            className={styles.Checkbox}
                                            checked={stateProductModal.formData.price_on_request}
                                            onChange={(e) => handlers.handleInputChange("price_on_request", e.target.checked)}
                                            disabled={isLoading}
                                        />
                                        <span className={styles.CheckboxText}>ราคาตามตกลง</span>
                                    </label>
                                )}
                                {stateProductModal.formData.type === "willing" && (
                                    <p className={styles.HelperText}>
                                        สินค้าประเภท "ยินดีให้" ไม่ต้องกำหนดราคา
                                    </p>
                                )}
                            </div>

                            {/* Price Note Field */}
                            <div className={styles.FormGroup}>
                                <label className={styles.Label}>หมายเหตุราคา</label>
                                <input
                                    type="text"
                                    className={styles.Input}
                                    value={stateProductModal.formData.price_note_th}
                                    onChange={(e) => handlers.handleInputChange("price_note_th", e.target.value)}
                                    placeholder="เช่น ราคาต่อ 1 กิโลกรัม"
                                    maxLength={255}
                                    disabled={isLoading}
                                />
                            </div>

                            {/* Stock Quantity Field */}
                            <div className={styles.FormGroup}>
                                <label className={styles.Label}>
                                    จำนวนคงเหลือ <span className={styles.Required}>*</span>
                                </label>
                                <input
                                    type="number"
                                    className={styles.Input}
                                    value={stateProductModal.formData.stock_quantity}
                                    onChange={(e) => handlers.handleInputChange("stock_quantity", e.target.value)}
                                    placeholder="0"
                                    min="0"
                                    disabled={isLoading}
                                    required
                                />
                            </div>

                            {/* Unit Field */}
                            <div className={styles.FormGroup}>
                                <label className={styles.Label}>หน่วย</label>
                                <input
                                    type="text"
                                    className={styles.Input}
                                    value={stateProductModal.formData.unit_th}
                                    onChange={(e) => handlers.handleInputChange("unit_th", e.target.value)}
                                    placeholder="เช่น ชิ้น, กิโลกรัม, ห่อ"
                                    maxLength={100}
                                    disabled={isLoading}
                                />
                            </div>
                        </div>

                        {/* Description Field */}
                        <div className={styles.FormGroup}>
                            <label className={styles.Label}>
                                รายละเอียดสินค้า <span className={styles.Required}>*</span>
                            </label>
                            <textarea
                                className={styles.Textarea}
                                value={stateProductModal.formData.description}
                                onChange={(e) => handlers.handleInputChange("description", e.target.value)}
                                placeholder="ใส่รายละเอียดสินค้า เช่น คุณภาพ สภาพ วิธีการใช้งาน หรือข้อมูลอื่นๆ"
                                rows="4"
                                disabled={isLoading}
                                required
                            />
                        </div>

                        {/* Materials Field */}
                        <div className={styles.FormGroup}>
                            <label className={styles.Label}>วัตถุดิบ</label>
                            <textarea
                                className={styles.Textarea}
                                value={stateProductModal.formData.materials_th}
                                onChange={(e) => handlers.handleInputChange("materials_th", e.target.value)}
                                placeholder="ใส่วัตถุดิบหรือส่วนประกอบของสินค้า"
                                rows="3"
                                maxLength={5000}
                                disabled={isLoading}
                            />
                        </div>

                        {/* Certifications Field */}
                        <div className={styles.FormGroup}>
                            <label className={styles.Label}>มาตรฐานรับรอง (บรรทัดละหนึ่งรายการ)</label>
                            <textarea
                                className={styles.Textarea}
                                value={stateProductModal.formData.certifications}
                                onChange={(e) => handlers.handleInputChange("certifications", e.target.value)}
                                placeholder="เช่น อย. หรือ GAP (หนึ่งรายการต่อบรรทัด)"
                                rows="3"
                                disabled={isLoading}
                            />
                        </div>

                        {/* Image Upload Section */}
                        <div className={styles.ImageSection}>
                            <label className={styles.Label}>รูปภาพสินค้า</label>
                        
                            {/* Thumbnail Upload */}
                            <div className={styles.ImageUploadGroup}>
                                <label className={styles.ImageLabel}>รูปหลัก (Thumbnail)</label>
                                <div className={styles.ImageUpload}>
                                    <input
                                        type="file"
                                        ref={stateProductModal.thumbnailInputRef}
                                        onChange={handlers.handleThumbnailChange}
                                        accept="image/*"
                                        className={styles.HiddenInput}
                                        disabled={isLoading}
                                    />
                                    <button
                                        type="button"
                                        className={styles.UploadButton}
                                        onClick={() => stateProductModal.thumbnailInputRef.current?.click()}
                                        disabled={isLoading}
                                    >
                                        <GoogleIcon iconType="upload" size="small" />
                                        เลือกรูปหลัก
                                    </button>
                                    {stateProductModal.thumbnailPreview && (
                                        <div className={styles.ImagePreview}>
                                            <img 
                                                src={stateProductModal.thumbnailPreview} 
                                                alt="Thumbnail preview" 
                                            />
                                            <button
                                                type="button"
                                                className={styles.RemoveImageButton}
                                                onClick={handlers.handleRemoveThumbnail}
                                                disabled={isLoading}
                                            >
                                                <GoogleIcon iconType="close" size="small" />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Cover Upload */}
                            <div className={styles.ImageUploadGroup}>
                                <label className={styles.ImageLabel}>รูปปก (Cover)</label>
                                <div className={styles.ImageUpload}>
                                    <input
                                        type="file"
                                        ref={stateProductModal.coverInputRef}
                                        onChange={handlers.handleCoverChange}
                                        accept="image/*"
                                        className={styles.HiddenInput}
                                        disabled={isLoading}
                                    />
                                    <button
                                        type="button"
                                        className={styles.UploadButton}
                                        onClick={() => stateProductModal.coverInputRef.current?.click()}
                                        disabled={isLoading}
                                    >
                                        <GoogleIcon iconType="upload" size="small" />
                                        เลือกรูปปก
                                    </button>
                                    {stateProductModal.coverPreview && (
                                        <div className={styles.ImagePreview}>
                                            <img 
                                                src={stateProductModal.coverPreview} 
                                                alt="Cover preview" 
                                            />
                                            <button
                                                type="button"
                                                className={styles.RemoveImageButton}
                                                onClick={handlers.handleRemoveCover}
                                                disabled={isLoading}
                                            >
                                                <GoogleIcon iconType="close" size="small" />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Additional Images Upload */}
                            <div className={styles.ImageUploadGroup}>
                                <label className={styles.ImageLabel}>รูปเพิ่มเติม (สูงสุด 5 รูป)</label>
                                <div className={styles.ImageUpload}>
                                    <input
                                        type="file"
                                        ref={stateProductModal.imagesInputRef}
                                        onChange={handlers.handleImagesChange}
                                        accept="image/*"
                                        multiple
                                        className={styles.HiddenInput}
                                        disabled={isLoading}
                                    />
                                    <button
                                        type="button"
                                        className={styles.UploadButton}
                                        onClick={() => stateProductModal.imagesInputRef.current?.click()}
                                        disabled={isLoading || stateProductModal.additionalImages.length >= 5}
                                    >
                                        <GoogleIcon iconType="upload" size="small" />
                                        เลือกรูปเพิ่มเติม
                                    </button>
                                    {stateProductModal.additionalImages.length > 0 && (
                                        <div className={styles.MultipleImagePreviews}>
                                            {stateProductModal.additionalImages.map((image, index) => (
                                                <div key={index} className={styles.ImagePreview}>
                                                    <img src={image.preview} alt={`Additional ${index + 1}`} />
                                                    <button
                                                        type="button"
                                                        className={styles.RemoveImageButton}
                                                        onClick={() => handlers.handleRemoveAdditionalImage(index)}
                                                        disabled={isLoading}
                                                    >
                                                        <GoogleIcon iconType="close" size="small" />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Recommend Toggle */}
                        <div className={styles.FormGroup}>
                            <label className={styles.CheckboxLabel}>
                                <input
                                    type="checkbox"
                                    className={styles.Checkbox}
                                    checked={stateProductModal.formData.isRecommend}
                                    onChange={(e) => handlers.handleInputChange("isRecommend", e.target.checked)}
                                    disabled={isLoading}
                                />
                                <span className={styles.CheckboxText}>แนะนำสินค้านี้</span>
                            </label>
                        </div>

                        {/* Error Message */}
                        {stateProductModal.error && (
                            <div className={styles.ErrorMessage}>
                                <GoogleIcon iconType="error" size="small" />
                                {stateProductModal.error}
                            </div>
                        )}

                        {/* Form Actions */}
                        <div className={styles.FormActions}>
                            <button
                                type="button"
                                className={styles.CancelButton}
                                onClick={onClose}
                                disabled={isLoading}
                            >
                                ยกเลิก
                            </button>
                            <button
                                type="submit"
                                className={styles.SubmitButton}
                                disabled={isLoading || !stateProductModal.isFormValid}
                            >
                                {isLoading && <div className={styles.LoadingSpinner} />}
                                <GoogleIcon iconType="save" size="small" />
                                {mode === "create" ? "เพิ่มสินค้า" : "บันทึกการแก้ไข"}
                            </button>
                        </div>
                    </form>

                    {showGlocalListing && <GlocalListingEditor productId={product.id} productTitle={product.title} />}
                </div>
            </div>
        </div>
    );
}