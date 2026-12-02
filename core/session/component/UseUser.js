import { useEffect, useState } from "react";
import app from "nystem";

let userNow;

const useUser = () => {
  const [user, setUser] = useState(userNow);

  useEffect(() => {
    let collection;
    let active = true;
    const change = ({ ids }) => {
      if (ids && !ids.includes(app.session.user?._id)) return;
      setUserEv();
    };

    const setUserEv = async () => {
      const { user: sessionUser } = app.session;
      const sessionCollection = sessionUser && app.database?.[sessionUser.contentType];
      if (sessionCollection !== collection) {
        collection?.off("update", change);
        collection = sessionCollection;
        collection?.on("update", change);
      }
      if (sessionUser && !sessionCollection) return;
      if (!sessionUser) {
        userNow = undefined;
        setUser(undefined);
        return;
      }

      const { get = [] } = app.contentType[sessionUser.contentType]._roles;
      const { data } = get.includes(sessionUser.role) ? await sessionCollection.get({ id: sessionUser._id }) : {};
      if (!active || app.session.user !== sessionUser || app.database[sessionUser.contentType] !== sessionCollection)
        return;

      userNow = { ...(data || sessionUser), contentType: sessionUser.contentType };
      setUser(userNow);
    };

    app.on(["login", "logout", "start"], -10, setUserEv);
    const timer = setTimeout(setUserEv, 0);

    return () => {
      active = false;
      clearTimeout(timer);
      collection?.off("update", change);
      app.off(["login", "logout", "start"], setUserEv);
    };
  }, []);
  return user;
};

export default useUser;
