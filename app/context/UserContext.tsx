import AsyncStorage from "@react-native-async-storage/async-storage";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { STORAGE_FOLDERS } from "../../constants/storageFolders";
import { uploadImage } from "../../services/storage";
import { db } from "../../src/config/firebase";
import { addSystemLog } from "../../src/services/firebase/firebaseConnectionService";
import type { UserProfile } from "../../src/types/models";
import { AuthContext } from "./AuthContext";

export const DEFAULT_OWNER_NAME = "SEKAR D";
export const DEFAULT_COMPANY_NAME = "AMMAN HOLLOW BRICKS";

export interface UserContextType {
  profile: UserProfile | null;
  loading: boolean;
  updateProfile: (updates: Partial<UserProfile> & Record<string, any>) => Promise<boolean>;
  resetProfileDetails: () => Promise<boolean>;
  uploadProfileImage: (
    uri: string | null | undefined,
    autoUpdateDoc?: boolean,
  ) => Promise<string | null>;
}

export const UserContext = createContext<UserContextType>({
  profile: null,
  loading: true,
  updateProfile: async () => false,
  resetProfileDetails: async () => false,
  uploadProfileImage: async () => null,
});

export function UserProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useContext(AuthContext);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const profileRef = useRef<UserProfile | null>(null);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  useEffect(() => {
    if (authLoading) {
      return;
    }

    if (!user) {
      profileRef.current = null;
      setProfile(null);
      setLoading(false);
      return;
    }

    let isMounted = true;
    const cacheKey = `@cached_user_profile_${user.uid}`;

    // 1. Immediately hydrate from local AsyncStorage for zero-delay UI
    AsyncStorage.getItem(cacheKey)
      .then((cached) => {
        if (cached && isMounted) {
          try {
            const parsed = JSON.parse(cached) as UserProfile;
            if (parsed && typeof parsed === "object") {
              setProfile((prev) => prev || parsed);
              setLoading(false);
            }
          } catch (e) {
            console.warn("Failed to parse cached user profile:", e);
          }
        }
      })
      .catch(() => { });

    // 2. Realtime listener to Firestore user document
    const userDocRef = doc(db, "users", user.uid);
    const unsubscribe = onSnapshot(
      userDocRef,
      async (docSnap) => {
        if (!isMounted) return;

        if (docSnap.exists()) {
          const raw = docSnap.data();
          const primaryCompName =
            raw.businessName ||
            raw.companyName ||
            raw.name ||
            raw.company?.name ||
            "My Business";
          const profileData: UserProfile = {
            id: docSnap.id,
            ...raw,
            businessName: primaryCompName,
            companyName: primaryCompName,
            name: primaryCompName,
            company: {
              ...(raw.company || {}),
              name: primaryCompName,
              businessName: primaryCompName,
              phone: raw.mobile || raw.phone || raw.company?.phone || "",
              email: raw.email || raw.company?.email || "",
              address: raw.address || raw.company?.address || "",
              gstin: raw.gstin || raw.gstNo || raw.taxId || raw.company?.gstin || "",
              logoUrl: raw.photoURL || raw.logoUrl || raw.company?.logoUrl || "",
            },
          };
          profileRef.current = profileData;
          setProfile(profileData);
          setLoading(false);

          try {
            await AsyncStorage.setItem(cacheKey, JSON.stringify(profileData));
          } catch (e) {
            console.warn("Failed to cache user profile:", e);
          }
        } else {
          // Profile does not exist yet (e.g. first-time Google sign-in or brand new account)
          const isMockGoogle =
            (await AsyncStorage.getItem("@is_mock_google_session")) === "true";
          const mockName =
            (await AsyncStorage.getItem("@mock_google_name")) || "Google Owner";
          const mockEmail =
            (await AsyncStorage.getItem("@mock_google_email")) || user.email || "";

          if (isMockGoogle) {
            await AsyncStorage.removeItem("@is_mock_google_session");
            await AsyncStorage.removeItem("@mock_google_name");
            await AsyncStorage.removeItem("@mock_google_email");
          }

          const providerId = user.providerData?.[0]?.providerId || "email";
          const isGoogle = providerId.includes("google") || isMockGoogle;

          const initialCompName = DEFAULT_COMPANY_NAME;
          const newProfile: UserProfile = {
            uid: user.uid,
            fullName: isMockGoogle ? mockName : user.displayName || DEFAULT_OWNER_NAME,
            businessName: initialCompName,
            companyName: initialCompName,
            name: initialCompName,
            company: {
              name: initialCompName,
              businessName: initialCompName,
              phone: user.phoneNumber || "",
              email: isMockGoogle ? mockEmail : user.email || "",
            },
            email: isMockGoogle ? mockEmail : user.email || "",
            mobile: user.phoneNumber || "",
            phone: user.phoneNumber || "",
            photoURL: user.photoURL || "",
            logoUrl: user.photoURL || "",
            provider: isGoogle ? "google" : "email",
            createdAt: serverTimestamp() as any,
            lastLogin: serverTimestamp() as any,
            role: "owner",
          };

          try {
            await setDoc(userDocRef, newProfile, { merge: true });
            if (isMounted) {
              profileRef.current = newProfile;
              setProfile(newProfile);
              setLoading(false);
              await AsyncStorage.setItem(cacheKey, JSON.stringify(newProfile));
            }
          } catch {
            if (isMounted) {
              profileRef.current = newProfile;
              setProfile(newProfile);
              setLoading(false);
            }
          }
        }
      },
      (error) => {
        console.warn("User profile onSnapshot error:", error);
        if (isMounted) {
          setLoading(false);
        }
      },
    );

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [user, authLoading]);

  const updateProfile = useCallback(
    async (updates: Partial<UserProfile> & Record<string, any>): Promise<boolean> => {
      if (!user) return false;
      try {
        const userDocRef = doc(db, "users", user.uid);
        const currentProfile = profileRef.current;
        const cleanUpdates: Partial<UserProfile> & Record<string, any> = { ...updates };

        // Ensure single source of truth for company name: any user only has ONE company name
        const resolvedCompanyName =
          cleanUpdates.businessName ||
          cleanUpdates.companyName ||
          cleanUpdates.name ||
          cleanUpdates.company?.name ||
          cleanUpdates.company?.businessName;
        if (
          resolvedCompanyName &&
          typeof resolvedCompanyName === "string" &&
          resolvedCompanyName.trim()
        ) {
          const trimmedCompName = resolvedCompanyName.trim();
          cleanUpdates.businessName = trimmedCompName;
          cleanUpdates.companyName = trimmedCompName;
          cleanUpdates.name = trimmedCompName;
        }

        // Ensure alias fields are synchronized across the entire app
        if (cleanUpdates.mobile && !cleanUpdates.phone) {
          cleanUpdates.phone = cleanUpdates.mobile;
        }
        if (cleanUpdates.phone && !cleanUpdates.mobile) {
          cleanUpdates.mobile = cleanUpdates.phone;
        }
        if (cleanUpdates.gstin) {
          cleanUpdates.gstNo = cleanUpdates.gstin;
          cleanUpdates.taxId = cleanUpdates.gstin;
        }
        if (cleanUpdates.photoURL) {
          cleanUpdates.logoUrl = cleanUpdates.photoURL;
        }

        const effectiveCompName =
          cleanUpdates.businessName ||
          currentProfile?.businessName ||
          currentProfile?.companyName ||
          currentProfile?.name ||
          "My Business";
        cleanUpdates.company = {
          ...(currentProfile?.company || {}),
          ...(cleanUpdates.company || {}),
          name: effectiveCompName,
          businessName: effectiveCompName,
          companyName: effectiveCompName,
          phone:
            cleanUpdates.mobile ||
            cleanUpdates.phone ||
            cleanUpdates.company?.phone ||
            currentProfile?.mobile ||
            currentProfile?.phone ||
            "",
          email:
            cleanUpdates.email ||
            cleanUpdates.company?.email ||
            currentProfile?.email ||
            "",
          address:
            cleanUpdates.address ||
            cleanUpdates.company?.address ||
            currentProfile?.address ||
            "",
          gstin:
            cleanUpdates.gstin ||
            cleanUpdates.gstNo ||
            cleanUpdates.taxId ||
            cleanUpdates.company?.gstin ||
            currentProfile?.gstin ||
            "",
          logoUrl:
            cleanUpdates.photoURL ||
            cleanUpdates.logoUrl ||
            cleanUpdates.company?.logoUrl ||
            currentProfile?.photoURL ||
            "",
        };

        // Optimistically update local profile and async cache
        const updatedProfile: UserProfile = {
          ...(currentProfile || {}),
          ...cleanUpdates,
          id: user.uid,
          uid: user.uid,
          updatedAt: new Date(),
        };
        profileRef.current = updatedProfile;
        setProfile(updatedProfile);

        const cacheKey = `@cached_user_profile_${user.uid}`;
        AsyncStorage.setItem(cacheKey, JSON.stringify(updatedProfile)).catch(() => { });

        await setDoc(
          userDocRef,
          {
            ...cleanUpdates,
            updatedAt: new Date(),
          },
          { merge: true },
        );
        return true;
      } catch (error) {
        console.error("UserContext updateProfile error:", error);
        return false;
      }
    },
    [user],
  );

  const resetProfileDetails = useCallback(async (): Promise<boolean> => {
    if (!user) return false;
    try {
      const userDocRef = doc(db, "users", user.uid);
      const isMockGoogle =
        (await AsyncStorage.getItem("@is_mock_google_session")) === "true";
      const mockName =
        (await AsyncStorage.getItem("@mock_google_name")) || DEFAULT_OWNER_NAME;
      const defaultFullName = isMockGoogle
        ? mockName
        : user.displayName || DEFAULT_OWNER_NAME;
      const defaultEmail = user.email || "";

      const defaultProfile: UserProfile = {
        id: user.uid,
        uid: user.uid,
        fullName: defaultFullName,
        designation: "Business Owner",
        businessName: DEFAULT_COMPANY_NAME,
        companyName: DEFAULT_COMPANY_NAME,
        name: DEFAULT_COMPANY_NAME,
        tagline: "",
        email: defaultEmail,
        mobile: user.phoneNumber || "",
        phone: user.phoneNumber || "",
        whatsapp: "",
        address: "",
        gstin: "",
        gstNo: "",
        taxId: "",
        photoURL: "",
        logoUrl: "",
        company: {
          name: DEFAULT_COMPANY_NAME,
          businessName: DEFAULT_COMPANY_NAME,
          companyName: DEFAULT_COMPANY_NAME,
          phone: user.phoneNumber || "",
          email: defaultEmail,
          address: "",
          gstin: "",
          logoUrl: "",
        },
        provider: user.providerData?.[0]?.providerId || "email",
        role: "owner",
        createdAt: profileRef.current?.createdAt || (serverTimestamp() as any),
        updatedAt: new Date(),
      };

      profileRef.current = defaultProfile;
      setProfile(defaultProfile);

      const cacheKey = `@cached_user_profile_${user.uid}`;
      AsyncStorage.setItem(cacheKey, JSON.stringify(defaultProfile)).catch(() => {});

      await setDoc(userDocRef, {
        ...defaultProfile,
        updatedAt: serverTimestamp(),
      });

      try {
        await addSystemLog(
          `Profile details reset in Firebase: ${DEFAULT_COMPANY_NAME} (${defaultFullName})`,
          "info"
        );
      } catch (logErr) {
        console.warn("Failed to add system log for profile reset:", logErr);
      }

      return true;
    } catch (error) {
      console.error("UserContext resetProfileDetails error:", error);
      return false;
    }
  }, [user]);

  const uploadProfileImage = useCallback(
    async (
      uri: string | null | undefined,
      autoUpdateDoc = false,
    ): Promise<string | null> => {
      if (!uri || !user) return null;
      try {
        const res = await uploadImage({
          uri,
          folder: STORAGE_FOLDERS.PROFILE,
          entityId: user.uid,
          userId: user.uid,
        });

        if (res.success && res.publicUrl) {
          if (autoUpdateDoc) {
            await updateProfile({ photoURL: res.publicUrl, logoUrl: res.publicUrl });
          }
          return res.publicUrl;
        }
        return uri;
      } catch (error) {
        console.error("Profile image upload error:", error);
        return uri;
      }
    },
    [user, updateProfile],
  );

  const contextValue = useMemo<UserContextType>(
    () => ({
      profile,
      loading: loading || authLoading,
      updateProfile,
      resetProfileDetails,
      uploadProfileImage,
    }),
    [profile, loading, authLoading, updateProfile, resetProfileDetails, uploadProfileImage],
  );

  return (
    <UserContext.Provider value={contextValue}>
      {children}
    </UserContext.Provider>
  );
}

export default function UserRoutePlaceholder() {
  return null;
}
