"use client";

import { useState } from "react";
import { Eye, EyeOff, Plus, WandSparkles } from "lucide-react";
import toast from "react-hot-toast";

import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useAppDispatch, useAppSelector } from "@/hooks/redux";
import { createUser } from "@/services/operations/user.api";
import type { CreateUserPayload } from "@/lib/types/user.types";
import type { RoleName } from "@/lib/constants/roles";
// every country, same list and phone check as the storefront sign-up form
import { COUNTRY_CODES, DEFAULT_COUNTRY, countryNameOf, dialCodeOf, isPhoneCountry, toE164 } from "@/lib/constants/countryCodes";
import type { CountryCode } from "libphonenumber-js";

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PASSWORD_LENGTH = 12;
const PASSWORD_SYMBOLS = "@#$%&*!?";

// always 12 characters: the email's name part (letters and digits only, up to 7),
// one symbol, then random digits to fill the rest (at least 4),
// e.g. "rahul.sharma@gmail.com" → "rahulsh@4821", "ab@x.com" → "ab#738215094"
function generatePasswordFromEmail(email: string): string | null {
    const prefix = email.trim().split("@")[0].replace(/[^A-Za-z0-9]/g, "").slice(0, PASSWORD_LENGTH - 5);
    if (!prefix) return null;

    const digitCount = PASSWORD_LENGTH - prefix.length - 1;
    const random = new Uint32Array(digitCount + 1);
    crypto.getRandomValues(random);

    const symbol = PASSWORD_SYMBOLS[random[0] % PASSWORD_SYMBOLS.length];
    const digits = Array.from(random.slice(1), (n) => n % 10).join("");

    return prefix + symbol + digits;
}

const initialForm = {
    fullName: "",
    email: "",
    phone: "",
    password: "",
    confirmPassword: "",
};

// Label that sits on the input's top border
function FloatingField({
    id,
    label,
    className,
    children,
}: {
    id: string;
    label: string;
    className?: string;
    children: React.ReactNode;
}) {
    return (
        <div className={cn("relative", className)}>
            <Label
                htmlFor={id}
                className="absolute -top-2 left-2.5 z-10 bg-white px-1 text-xs font-normal text-slate-700"
            >
                {label}
            </Label>
            {children}
        </div>
    );
}

function PasswordInput({
    id,
    placeholder,
    value,
    onChange,
    onGenerate,
}: {
    id: string;
    placeholder: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    /** Shows a "generate password" button; return false if nothing was generated */
    onGenerate?: () => boolean;
}) {
    const [show, setShow] = useState(false);

    return (
        <div className="relative">
            <Input
                id={id}
                type={show ? "text" : "password"}
                placeholder={placeholder}
                value={value}
                onChange={onChange}
                autoComplete="new-password"
                className={cn("h-11 bg-white", onGenerate ? "pr-17" : "pr-10")}
            />
            <div className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-2.5">
                {onGenerate && (
                    <button
                        type="button"
                        // show the generated password so the admin can note it down
                        onClick={() => onGenerate() && setShow(true)}
                        className="text-muted-foreground hover:text-foreground"
                        aria-label="Generate password"
                        title="Generate password from email"
                    >
                        <WandSparkles className="h-4 w-4" />
                    </button>
                )}
                <button
                    type="button"
                    onClick={() => setShow((prev) => !prev)}
                    className="text-muted-foreground hover:text-foreground"
                    aria-label={show ? "Hide password" : "Show password"}
                >
                    {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
            </div>
        </div>
    );
}

interface AddUserDialogProps {
    triggerLabel?: string;
    title?: string;
    description?: string;
    submitLabel?: string;
    successMessage?: string;

    /**
     * Custom create (e.g. create + register for an auction). Resolve on
     * success — with a message to toast instead of `successMessage`, if
     * given — and reject with a message string on failure. Default: the
     * plain "create user" API.
     */
    onCreate?: (payload: CreateUserPayload) => Promise<string | void>;
    /** Request in flight — used with `onCreate` */
    busy?: boolean;

    /**
     * Show a required role picker (Settings → Team). Without it the account
     * is created as a bidder.
     */
    roleOptions?: RoleOption[];
}

export interface RoleOption {
    value: RoleName;
    label: string;
    /** e.g. the Super Admin limit is reached */
    disabled?: boolean;
    hint?: string;
}

export default function AddUserDialog({
    triggerLabel = "Add Users",
    title = "Add New User",
    description = "Create a website login account on behalf of a user so they can explore the platform.",
    submitLabel = "Create User",
    successMessage = "User created successfully",
    onCreate,
    busy,
    roleOptions,
}: AddUserDialogProps = {}) {
    const dispatch = useAppDispatch();
    const userSliceCreating = useAppSelector((state) => state.user.creatingUser);
    const creatingUser = onCreate ? Boolean(busy) : userSliceCreating;

    const [open, setOpen] = useState(false);
    // the phone number's country (ISO code — several countries share a dialling code, e.g. +1)
    const [phoneCountry, setPhoneCountry] = useState<CountryCode>(DEFAULT_COUNTRY);
    const [formData, setFormData] = useState(initialForm);
    const [role, setRole] = useState<RoleName | "">("");

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { id, value } = e.target;
        setFormData((prev) => ({ ...prev, [id]: value }));
    };

    // fills both password fields from the email
    const handleGeneratePassword = () => {
        const password = generatePasswordFromEmail(formData.email);
        if (!password) {
            toast.error("Enter the email address first to generate a password");
            return false;
        }
        setFormData((prev) => ({ ...prev, password, confirmPassword: password }));
        return true;
    };

    const handleOpenChange = (next: boolean) => {
        setOpen(next);
        if (!next) {
            setFormData(initialForm);
            setPhoneCountry(DEFAULT_COUNTRY);
            setRole("");
        }
    };

    const isFilled = Object.values(formData).every((v) => v.trim() !== "") && (!roleOptions || role !== "");

    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();

        // valid for the chosen country (lengths differ by country), in E.164: +447911123456
        const phone = toE164(formData.phone, phoneCountry);

        if (!formData.fullName.trim()) {
            toast.error("Please enter the full name");
            return;
        }
        if (!emailRegex.test(formData.email.trim())) {
            toast.error("Please enter a valid email address");
            return;
        }
        if (!phone) {
            toast.error(`Please enter a valid ${countryNameOf(phoneCountry)} phone number`);
            return;
        }
        if (formData.password.length < 8) {
            toast.error("Password must be at least 8 characters");
            return;
        }
        if (formData.password !== formData.confirmPassword) {
            toast.error("Passwords do not match");
            return;
        }

        if (roleOptions && !role) {
            toast.error("Please select a role");
            return;
        }

        const payload: CreateUserPayload = {
            fullName: formData.fullName.trim(),
            email: formData.email.trim(),
            phone,
            password: formData.password,
            ...(roleOptions && role ? { roleName: role } : {}),
        };

        try {
            const message = onCreate
                ? await onCreate(payload)
                : (await dispatch(createUser(payload)).unwrap()).message;

            toast.success(message || successMessage);
            handleOpenChange(false);
        } catch (error) {
            toast.error(typeof error === "string" ? error : "Could not create user. Try again.");
        }
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger
                render={
                    <Button className="px-3 py-4.5 text-[15px] bg-dashboardButton hover:bg-amber-500" />
                }
            >
                <Plus />
                {triggerLabel}
            </DialogTrigger>

            <DialogContent
                className="gap-6 bg-white p-6 sm:max-w-md [&>[data-slot=dialog-close]]:top-5 [&>[data-slot=dialog-close]]:right-5 [&>[data-slot=dialog-close]]:rounded-md [&>[data-slot=dialog-close]]:border"
            >
                <DialogHeader className="pr-10">
                    <DialogTitle className="text-2xl font-bold">{title}</DialogTitle>
                    <DialogDescription className="text-[13px] text-[#62666F]">{description}</DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="flex flex-col gap-6">
                    <div className="flex flex-col gap-5">
                        <FloatingField id="fullName" label="Full name">
                            <Input
                                id="fullName"
                                placeholder="Enter full name"
                                value={formData.fullName}
                                onChange={handleChange}
                                className="h-11 bg-white"
                            />
                        </FloatingField>

                        <div className="flex items-center gap-2">
                            <Select
                                value={phoneCountry}
                                onValueChange={(value) => value && isPhoneCountry(value) && setPhoneCountry(value)}
                            >
                                <SelectTrigger
                                    className="h-11! w-24 shrink-0 bg-white"
                                    aria-label={`Country code: ${countryNameOf(phoneCountry)} ${dialCodeOf(phoneCountry)}`}
                                    title={countryNameOf(phoneCountry)}
                                >
                                    {/* the box shows just the code; the list has every country by name */}
                                    <SelectValue>{dialCodeOf(phoneCountry)}</SelectValue>
                                </SelectTrigger>
                                <SelectContent className="max-h-72 bg-white">
                                    <SelectGroup>
                                        {COUNTRY_CODES.map((item) => (
                                            <SelectItem key={item.country} value={item.country}>
                                                {item.name} ({item.dialCode})
                                            </SelectItem>
                                        ))}
                                    </SelectGroup>
                                </SelectContent>
                            </Select>

                            <FloatingField id="phone" label="Phone number" className="flex-1">
                                <Input
                                    id="phone"
                                    type="tel"
                                    inputMode="numeric"
                                    placeholder="Enter phone number"
                                    value={formData.phone}
                                    onChange={handleChange}
                                    className="h-11 bg-white"
                                />
                            </FloatingField>
                        </div>

                        <FloatingField id="email" label="Email Address">
                            <Input
                                id="email"
                                type="email"
                                placeholder="Enter email address"
                                value={formData.email}
                                onChange={handleChange}
                                className="h-11 bg-white"
                            />
                        </FloatingField>

                        {roleOptions && (
                            <FloatingField id="role" label="Role">
                                <Select
                                    value={role}
                                    onValueChange={(value) => value && setRole(value as RoleName)}
                                >
                                    <SelectTrigger id="role" className="h-11! w-full bg-white" aria-label="Role">
                                        <SelectValue>
                                            {role ? (
                                                roleOptions.find((r) => r.value === role)?.label
                                            ) : (
                                                <span className="text-muted-foreground">Select a role</span>
                                            )}
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent className="bg-white">
                                        <SelectGroup>
                                            {roleOptions.map((option) => (
                                                <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
                                                    {option.label}
                                                    {option.hint && (
                                                        <span className="ml-2 text-[11px] text-muted-foreground">
                                                            {option.hint}
                                                        </span>
                                                    )}
                                                </SelectItem>
                                            ))}
                                        </SelectGroup>
                                    </SelectContent>
                                </Select>
                            </FloatingField>
                        )}
                    </div>

                    <div className="flex flex-col gap-5 rounded-[8px] bg-[#F4F4F4] p-4">
                        <div>
                            <h4 className="text-base font-semibold">Security &amp; access</h4>
                            <p className="text-xs text-[#62666F]">
                                Set the password and activation state for the new account.
                            </p>
                        </div>

                        <FloatingField id="password" label="Password">
                            <PasswordInput
                                id="password"
                                placeholder="Create password"
                                value={formData.password}
                                onChange={handleChange}
                                onGenerate={handleGeneratePassword}
                            />
                        </FloatingField>

                        <FloatingField id="confirmPassword" label="Confirm Password">
                            <PasswordInput
                                id="confirmPassword"
                                placeholder="Confirm password"
                                value={formData.confirmPassword}
                                onChange={handleChange}
                            />
                        </FloatingField>
                    </div>

                    <DialogFooter className="mx-0 mb-0 grid grid-cols-2 gap-3 rounded-none border-t-0 bg-transparent p-0">
                        <DialogClose render={<Button type="button" variant="outline" className="h-11" />}>
                            Cancel
                        </DialogClose>
                        <Button
                            type="submit"
                            disabled={!isFilled || creatingUser}
                            className="h-11 bg-dashboardButton text-black hover:bg-amber-500 disabled:bg-[#E5E5E5] disabled:text-[#9A9A9A] disabled:opacity-100"
                        >
                            {creatingUser ? "Creating..." : submitLabel}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
