/**
 * Dynamically injects Cloudinary transformations (f_auto, q_auto, width scaling)
 * to reduce image payload sizes by 80-90%.
 */
export function optimizeCloudinaryUrl(url, width = 600) {
    if (!url || typeof url !== 'string') return url;
    if (url.includes('res.cloudinary.com') && url.includes('/upload/')) {
        if (url.includes('/f_auto') || url.includes('/q_auto')) {
            return url;
        }
        return url.replace('/upload/', `/upload/f_auto,q_auto,w_${width}/`);
    }
    return url;
}
