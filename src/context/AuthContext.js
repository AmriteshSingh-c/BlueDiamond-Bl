import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as authService from "../services/auth";

const UserContext = createContext();

// Who is signed in AND what they may do. `role` is only set for an active person
// with a profile; everybody else has role === null and sees no data (the Firestore
// rules say the same thing on the server).
export const AuthContextProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);

  useEffect(
    () =>
      authService.onAuth((u) => {
        setUser(u);
        setProfile(null);
        setProfileReady(!u);
        setAuthReady(true);
      }),
    []
  );

  const uid = user && user.uid;
  useEffect(() => {
    if (!uid) return undefined;
    return authService.subscribeProfile(
      uid,
      (p) => {
        setProfile(p);
        setProfileReady(true);
      },
      () => {
        setProfile(null);
        setProfileReady(true);
      }
    );
  }, [uid]);

  // Somebody who HAD access and is deactivated while signed in is signed out straight away
  // (the rules already refuse them all data; this also ends their session).
  const hadAccess = useRef(false);
  useEffect(() => {
    if (profile && profile.active) hadAccess.current = true;
    else if (hadAccess.current && user && profile && !profile.active) {
      hadAccess.current = false;
      authService.logout();
    }
    if (!user) hadAccess.current = false;
  }, [profile, user]);

  const value = useMemo(() => {
    const role = profile && profile.active ? profile.role : null;
    const access = !user ? "signed-out" : !profile ? "no-profile" : !profile.active ? "inactive" : "ok";
    return {
      user,
      profile,
      role,
      access,
      loading: !authReady || (!!user && !profileReady),
      signIn: authService.signIn,
      logout: authService.logout,
    };
  }, [user, profile, authReady, profileReady]);

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
};

export const UserAuth = () => useContext(UserContext);
