import React, { useEffect, useId, useRef, useState } from 'react';
import { LuChevronDown, LuCheck } from 'react-icons/lu';

const SelectDropdown = ({ options = [], value, onChange, placeholder, labelledBy }) => {
    const [isOpen, setIsOpen] = useState(false);
    const listId = useId();
    const listRef = useRef(null);

    // The list is a popover: the browser closes it on an outside click or
    // Escape, and it sits in the top layer, so a modal or a scrolling panel
    // never clips it. This only mirrors open/closed for the chevron.
    useEffect(() => {
        const list = listRef.current;
        const onToggle = (e) => setIsOpen(e.newState === 'open');
        list.addEventListener('toggle', onToggle);
        return () => list.removeEventListener('toggle', onToggle);
    }, []);

    const selected = options.find((opt) => opt.value === value);

    const choose = (next) => {
        onChange(next);
        listRef.current?.hidePopover();
    };

    return (
        <div className="w-full mt-2">
            <button
                type="button"
                popoverTarget={listId}
                aria-haspopup="listbox"
                aria-labelledby={labelledBy}
                className="field flex justify-between items-center gap-2 text-left cursor-pointer"
            >
                <span className={selected ? 'text-beam' : 'text-dusk'}>
                    {selected?.label || placeholder}
                </span>
                <LuChevronDown
                    className={`text-mist shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                />
            </button>

            <ul
                id={listId}
                ref={listRef}
                popover="auto"
                role="listbox"
                className="anchored anchored-field enter-drop origin-top panel panel-raised panel-blur p-1 overflow-hidden"
            >
                {options.map((option) => {
                    const current = option.value === value;
                    return (
                        <li key={option.value}>
                            <button
                                type="button"
                                role="option"
                                aria-selected={current}
                                onClick={() => choose(option.value)}
                                className={`w-full flex items-center justify-between gap-2 text-left text-sm px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                                    current ? 'text-signal bg-signal/10' : 'text-mist hover:text-beam hover:bg-white/6'
                                }`}
                            >
                                {option.label}
                                {current && <LuCheck className="shrink-0" />}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
};

export default SelectDropdown;
