/** The 3D loading view of the open shipment, in a dialog. */
import Modal from '../ui/Modal';
import { BoxIcon } from '../icons/Icons';
import LoadPlanView from './LoadPlanView';

const LoadPlanModal = ({ isOpen, onClose, ...rest }) => (
  <Modal isOpen={isOpen} onClose={onClose} title="3D loading view" icon={<BoxIcon />} size="4xl" maxHeight="max-h-[95vh]" sheetOnMobile>
    {/* Only while open: the plan is not worked out, nor 3D loaded, until asked for. */}
    {isOpen && <div className="pt-4"><LoadPlanView {...rest} /></div>}
  </Modal>
);

export default LoadPlanModal;
