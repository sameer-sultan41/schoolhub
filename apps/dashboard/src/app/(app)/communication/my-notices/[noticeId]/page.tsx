import { Container } from "@/app/(app)/shell/partials/common/container";
import { MyNoticeDetail } from "@/features/communication/my-notices/my-notice-detail";

export default async function CommunicationMyNoticePage({
  params,
}: {
  params: Promise<{ noticeId: string }>;
}) {
  const { noticeId } = await params;
  return (
    <Container>
      <MyNoticeDetail noticeId={noticeId} />
    </Container>
  );
}
