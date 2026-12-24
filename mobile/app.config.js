// app.json is the task manager. `EDITION=jewellery` builds the jewellery firm's own app: its own name and package,
// pointed at that firm's server (EXPO_PUBLIC_API_URL), and push only with that firm's own Firebase file.
module.exports = ({ config }) => {
    if (process.env.EDITION !== 'jewellery') return config;
    const { googleServicesFile, ...android } = config.android;
    return {
        ...config,
        name: process.env.APP_NAME || 'Jewellery Manager',
        slug: 'jewellery-manager',
        android: {
            ...android,
            package: process.env.APP_PACKAGE || 'com.taskmanager.jewellery',
            ...(process.env.GOOGLE_SERVICES_FILE && { googleServicesFile: process.env.GOOGLE_SERVICES_FILE }),
        },
        extra: { ...config.extra, apiUrl: process.env.EXPO_PUBLIC_API_URL || '' },
        plugins: [...config.plugins, ['expo-camera', { cameraPermission: 'Allow the app to use the camera to scan tags and photograph pieces.', recordAudioAndroid: false }]],
    };
};
