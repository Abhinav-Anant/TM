import React, { useContext, useEffect, useRef, useState } from 'react';
import { HiOutlineMenu, HiOutlineX } from 'react-icons/hi';
import SideMenu from './SideMenu';
import NotificationBell from './NotificationBell';
import ThemeToggle from './ThemeToggle';
import CommandPalette from '../CommandPalette';
import { UserContext } from '../../context/userContext';

const Navbar = ({ activeMenu }) => {
    const [openSideMenu, setOpenSideMenu] = useState(false);
    const { user } = useContext(UserContext);
    const drawerRef = useRef(null);

    // A modal <dialog>: focus stays in the menu, the page behind is inert and
    // Escape closes it, all from the browser.
    useEffect(() => {
        const drawer = drawerRef.current;
        if (!drawer) return;
        if (openSideMenu && !drawer.open) drawer.showModal();
        if (!openSideMenu && drawer.open) drawer.close();
    }, [openSideMenu]);

    // Widening to the desktop layout shows the rail, so the drawer goes away.
    useEffect(() => {
        const desktop = window.matchMedia('(min-width: 1081px)');
        const onChange = (e) => e.matches && setOpenSideMenu(false);
        desktop.addEventListener('change', onChange);
        return () => desktop.removeEventListener('change', onChange);
    }, []);

    return (
        <header className="vt-bar sticky top-0 z-40 h-(--header-h) flex items-center gap-4 px-5 md:px-7 bg-void/70 backdrop-blur-xl border-b border-white/8">
            <button
                className="min-[1081px]:hidden text-mist hover:text-beam transition-colors cursor-pointer"
                aria-label={openSideMenu ? 'Close menu' : 'Open menu'}
                aria-expanded={openSideMenu}
                onClick={() => setOpenSideMenu((v) => !v)}
            >
                {openSideMenu ? <HiOutlineX className="text-2xl" /> : <HiOutlineMenu className="text-2xl" />}
            </button>

            <div className="flex items-center gap-2.5">
                {/* A lit aperture - the light source the whole interface is built around. */}
                <span className="relative grid place-items-center w-7 h-7 rounded-lg bg-deck border border-white/10">
                    <span className="w-2.5 h-2.5 rounded-full bg-signal shadow-[0_0_14px_3px_rgba(255,176,32,0.65)]" />
                </span>
                <h1 className="font-display text-base font-semibold text-beam tracking-tight">Task Manager</h1>
            </div>

            <div className="ml-auto flex items-center gap-1">
                {user && <CommandPalette />}
                <ThemeToggle />
                {user && <NotificationBell />}
            </div>

            {/* Mobile drawer. The dialog fills the viewport, so a tap anywhere
                outside the menu (the header included) lands on it and closes. */}
            <dialog
                ref={drawerRef}
                className="modal drawer"
                aria-label="Main menu"
                onCancel={(e) => { e.preventDefault(); setOpenSideMenu(false); }}
                onClose={() => setOpenSideMenu(false)}
                onClick={(e) => { if (e.target === drawerRef.current) setOpenSideMenu(false); }}
            >
                <div className="drawer-panel shadow-[12px_0_40px_-12px_rgba(0,0,0,0.9)]">
                    <SideMenu
                        variant="drawer"
                        activeMenu={activeMenu}
                        onNavigate={() => setOpenSideMenu(false)}
                    />
                </div>
            </dialog>
        </header>
    );
};

export default Navbar;
