import React, { useEffect, useState } from 'react';

export const LOGO_URL = '/api/branding/logo';
export const LOGO_CHANGED = 'branding:logo';

/** The company logo the admin set (or the bundled default). Re-fetches when the admin changes it. */
const Logo = ({ className = 'h-8' }) => {
    const [version, setVersion] = useState(0);
    useEffect(() => {
        const bump = () => setVersion(Date.now());
        window.addEventListener(LOGO_CHANGED, bump);
        return () => window.removeEventListener(LOGO_CHANGED, bump);
    }, []);

    return (
        <img
            src={version ? `${LOGO_URL}?v=${version}` : LOGO_URL}
            alt="Company logo"
            className={`${className} w-auto rounded-md bg-white p-0.5 object-contain`}
        />
    );
};

export default Logo;
